export class CommandError extends Error {
    readonly code: "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "BUSY" | "FAILED";

    constructor(code: CommandError["code"], message: string) {
        super(message);
        this.code = code;
    }
}
