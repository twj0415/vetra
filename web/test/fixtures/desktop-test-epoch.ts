let nextEpoch = 100;

// Integration suites share the production singleton but not a fixture lifetime.
export function allocateDesktopTestEpochs() {
    const first = nextEpoch;
    nextEpoch += 100;
    return first;
}
