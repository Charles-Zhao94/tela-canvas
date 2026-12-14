/* Bindings for the published tela C ABI (TELA_ABI_VERSION 5).
   Signatures follow https://github.com/sfumato-ai/tela/blob/main/native/include/tela/engine.h
   This file does not include or redistribute that header. If sizeof our transcription
   disagrees with tela_*_bytes() from the loaded library, render is refused. */
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
static char win_err[256];
static void* dlopen(const char* path, int flags) {
    (void)flags;
    int n = MultiByteToWideChar(CP_UTF8, 0, path, -1, NULL, 0);
    if (n <= 0) {
        snprintf(win_err, sizeof win_err, "bad library path");
        return NULL;
    }
    wchar_t* wide = (wchar_t*)malloc(sizeof(wchar_t) * (size_t)n);
    if (!wide) return NULL;
    MultiByteToWideChar(CP_UTF8, 0, path, -1, wide, n);
    HMODULE handle = LoadLibraryExW(wide, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    free(wide);
    if (!handle) snprintf(win_err, sizeof win_err, "LoadLibrary failed (%lu)", (unsigned long)GetLastError());
    return (void*)handle;
}
static void* dlsym(void* lib, const char* name) { return (void*)GetProcAddress((HMODULE)lib, name); }
static int dlclose(void* lib) { return FreeLibrary((HMODULE)lib) ? 0 : -1; }
static const char* dlerror(void) { return win_err; }
#define RTLD_NOW 0
#define RTLD_LOCAL 0
#else
#define _POSIX_C_SOURCE 200809L
#include <dlfcn.h>
#endif

typedef struct tela_engine tela_engine;

typedef enum tela_stage {
    TELA_STAGE_ENCODE_START = 0,
    TELA_STAGE_ENCODE_DONE = 1,
    TELA_STAGE_SAMPLE_START = 2,
    TELA_STAGE_BLOCK = 3,
    TELA_STAGE_STEP_X0 = 4,
    TELA_STAGE_DECODE_START = 5,
    TELA_STAGE_DECODE_DONE = 6,
    TELA_STAGE_DONE = 7,
    TELA_STAGE_CALIBRATE = 8
} tela_stage;

typedef struct tela_picture {
    const uint8_t* rgb;
    int width, height;
    double megapixels;
    uint64_t window_mask;
} tela_picture;

typedef struct tela_video {
    const uint8_t* rgb;
    int frames, width, height;
    float fps;
    double megapixels;
    const float* audio;
    int audio_samples, audio_rate, audio_channels;
    uint64_t window_mask;
} tela_video;

typedef struct tela_audio_ref {
    const float* pcm;
    int samples, rate, channels;
} tela_audio_ref;

typedef struct tela_inputs {
    const uint8_t* guide;
    int guide_frames, guide_width, guide_height;
    float guide_fps;
    const uint8_t* sheet;
    int sheet_width, sheet_height;
    const char* prompt;
    const float* audio;
    int audio_samples, audio_rate, audio_channels;
    int width, height, frames;
    uint64_t seed;
    const char* request;
    const struct tela_picture* sheets;
    int sheet_count;
    const char* prompt_neg;
    float cfg_scale;
    const struct tela_video* guides;
    int guide_count;
    const struct tela_audio_ref* audio_refs;
    int audio_ref_count;
} tela_inputs;

typedef struct tela_outputs {
    const uint8_t* frames;
    int frame_count, width, height;
    const float* audio;
    int audio_samples, audio_rate;
    const float* latent;
    size_t latent_floats;
    int is_cache_hit;
    double encode_ms, pack_ms, sample_ms, decode_ms, restore_ms;
    const double* step_ms;
    int steps;
    size_t peak_bytes;
} tela_outputs;

typedef struct tela_progress_event {
    tela_stage stage;
    int step, steps;
    int block, blocks;
    int frames, width, height;
    int video_t, video_h, video_w;
    int packed_rows;
    int resident_blocks, total_blocks;
    int is_spark;
    float spark_topk;
    int cc;
    const char* gpu_name;
    const char* quant;
    size_t vram_budget;
    size_t stream_bytes;
    double stage_ms;
    double encode_ms, dit_ms, decode_ms;
    const float* denoised;
    int is_device;
    void* cuda_stream;
    const char* label;
    const uint8_t* decoded_rgb;
    int decoded_w, decoded_h;
    int latent_channels;
    double step_tflops;
} tela_progress_event;

typedef void (*tela_progress_fn)(void* ctx, const tela_progress_event* event);
typedef void (*preview_cb)(const char* job, int step, int steps, const uint8_t* rgb, int w, int h);
typedef void (*output_cb)(const uint8_t* rgb, int w, int h);

static void* lib;
static tela_engine* engine;
static char detail[512] = "libtela is not loaded";
static preview_cb on_preview;
static output_cb on_output;
static const char* active_job;
static int loaded;

static tela_engine* (*p_open)(const char* const*, int);
static int (*p_set)(tela_engine*, const char* const*, int);
static int (*p_render)(tela_engine*, const tela_inputs*, tela_outputs*);
static void (*p_close)(tela_engine*);
static const char* (*p_error)(const tela_engine*);
static size_t (*p_inputs_bytes)(void);
static void (*p_set_progress)(tela_engine*, tela_progress_fn, void*);
static uint32_t (*p_abi)(void);
static size_t (*p_progress_bytes)(void);
static void (*p_cancel)(tela_engine*);
static int (*p_free_vram)(tela_engine*);

static void set_detail(const char* text) {
    snprintf(detail, sizeof detail, "%s", text ? text : "");
}

static void on_engine_progress(void* ctx, const tela_progress_event* event) {
    (void)ctx;
    if (!on_preview || !event || !active_job) return;
    const uint8_t* rgb = NULL;
    int w = 0, h = 0;
    if (event->decoded_rgb && event->decoded_w > 0 && event->decoded_h > 0) {
        rgb = event->decoded_rgb;
        w = event->decoded_w;
        h = event->decoded_h;
    }
    on_preview(active_job, event->step + 1, event->steps > 0 ? event->steps : 1, rgb, w, h);
}

int glue_loaded(void) { return loaded; }
const char* glue_detail(void) { return detail; }

int glue_try_load(const char* path) {
    loaded = 0;
    if (engine && p_close) {
        p_close(engine);
        engine = NULL;
    }
    if (lib) {
        dlclose(lib);
        lib = NULL;
    }
    if (!path || !path[0]) {
        set_detail("未找到 libtela.so。安装 tela 0.5（ABI 5）后设置 TELA_LIBRARY");
        return 0;
    }
    lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!lib) {
        set_detail(dlerror());
        return 0;
    }
#define BIND(name, slot, type) slot = (type)dlsym(lib, name); if (!(slot)) { set_detail("missing symbol " name); return 0; }
    BIND("tela_abi_version", p_abi, uint32_t (*)(void))
    BIND("tela_open", p_open, tela_engine* (*)(const char* const*, int))
    BIND("tela_set", p_set, int (*)(tela_engine*, const char* const*, int))
    BIND("tela_render", p_render, int (*)(tela_engine*, const tela_inputs*, tela_outputs*))
    BIND("tela_close", p_close, void (*)(tela_engine*))
    BIND("tela_error", p_error, const char* (*)(const tela_engine*))
    BIND("tela_inputs_bytes", p_inputs_bytes, size_t (*)(void))
    BIND("tela_set_progress", p_set_progress, void (*)(tela_engine*, tela_progress_fn, void*))
    BIND("tela_progress_event_bytes", p_progress_bytes, size_t (*)(void))
    BIND("tela_cancel", p_cancel, void (*)(tela_engine*))
    BIND("tela_free_vram", p_free_vram, int (*)(tela_engine*))
#undef BIND
    if (p_abi() != 5u) {
        set_detail("tela_abi_version is not 5");
        return 0;
    }
    if (p_inputs_bytes() != sizeof(tela_inputs)) {
        snprintf(detail, sizeof detail, "tela_inputs size mismatch: library %zu, binding %zu", p_inputs_bytes(), sizeof(tela_inputs));
        return 0;
    }
    if (p_progress_bytes() != sizeof(tela_progress_event)) {
        snprintf(detail, sizeof detail, "tela_progress_event size mismatch: library %zu, binding %zu", p_progress_bytes(), sizeof(tela_progress_event));
        return 0;
    }
    loaded = 1;
    set_detail("libtela ABI 5");
    return 1;
}

void glue_set_preview(preview_cb cb) { on_preview = cb; }
void glue_set_output(output_cb cb) { on_output = cb; }

int glue_render(const char* job, const char* checkpoint, const char* prompt, int steps, float cfg, const char* upscaler, const char* tokenizer) {
    if (!loaded) {
        set_detail("engine is not loaded");
        return 1;
    }
    char checkpoint_opt[1024];
    char steps_opt[64];
    char upscaler_opt[128];
    char tokenizer_opt[1024];
    const char* opts[6];
    int count = 0;
    if (checkpoint && checkpoint[0]) {
        snprintf(checkpoint_opt, sizeof checkpoint_opt, "checkpoint=%s", checkpoint);
        opts[count++] = checkpoint_opt;
    }
    if (steps > 0) {
        snprintf(steps_opt, sizeof steps_opt, "steps=%d", steps);
        opts[count++] = steps_opt;
    }
    if (upscaler && upscaler[0]) {
        snprintf(upscaler_opt, sizeof upscaler_opt, "upscaler=%s", upscaler);
        opts[count++] = upscaler_opt;
    }
    if (tokenizer && tokenizer[0]) {
        snprintf(tokenizer_opt, sizeof tokenizer_opt, "tokenizer=%s", tokenizer);
        opts[count++] = tokenizer_opt;
    }
    if (!engine) {
        engine = p_open(opts, count);
    } else if (p_set(engine, opts, count) != 0) {
        const char* err = p_error(engine);
        set_detail(err && err[0] ? err : "tela_set failed");
        return 1;
    }
    if (!engine) {
        const char* err = p_error(NULL);
        set_detail(err && err[0] ? err : "tela_open failed");
        return 1;
    }
    p_set_progress(engine, on_engine_progress, NULL);
    tela_inputs inputs;
    memset(&inputs, 0, sizeof inputs);
    inputs.prompt = prompt ? prompt : "";
    inputs.cfg_scale = cfg;
    active_job = job;
    tela_outputs outputs;
    memset(&outputs, 0, sizeof outputs);
    int rc = p_render(engine, &inputs, &outputs);
    active_job = NULL;
    if (rc != 0) {
        const char* err = p_error(engine);
        set_detail(err && err[0] ? err : "tela_render failed");
        return 1;
    }
    if (on_output && outputs.frames && outputs.frame_count > 0 && outputs.width > 0 && outputs.height > 0) {
        size_t frame_bytes = (size_t)outputs.width * (size_t)outputs.height * 3;
        const uint8_t* frame = outputs.frames + frame_bytes * (size_t)(outputs.frame_count - 1);
        on_output(frame, outputs.width, outputs.height);
    }
    set_detail("tela_render ok");
    return 0;
}

void glue_cancel(void) {
    if (loaded && engine) p_cancel(engine);
}

int glue_free_vram(void) {
    if (!loaded || !engine) return 1;
    return p_free_vram(engine);
}
