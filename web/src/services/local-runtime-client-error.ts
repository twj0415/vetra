export class LocalRuntimeClientError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly status = 0,
    ) {
        super(message);
        this.name = "LocalRuntimeClientError";
    }
}
