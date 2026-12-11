import { expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import fixtures from "../../backend/contracts/desktop/fixtures/control.json";
import schema from "../../backend/contracts/desktop/control.schema.json";
import type { ControlMessage } from "../src/services/desktop/control.generated";

const validate = new Ajv2020({strict: true, strictTypes: false}).compile<ControlMessage>(schema);

for (const item of fixtures) {
    test(item.name, () => expect(validate(item.message)).toBe(item.valid));
}
