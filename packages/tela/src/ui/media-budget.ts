/** 同时播放的视频路数上限。画布播放器接入前，设置页用它展示预算。 */
export function canStartVideo(activeCount: number, limit: number) {
    if (!Number.isInteger(activeCount) || activeCount < 0) return false;
    if (!Number.isInteger(limit) || limit < 1) return false;
    return activeCount < limit;
}
