pub mod generated;

use std::sync::LazyLock;

static SCHEMA: LazyLock<jsonschema::Validator> = LazyLock::new(|| {
    let schema: serde_json::Value =
        serde_json::from_str(include_str!("../../control.schema.json")).expect("schema JSON");
    jsonschema::draft202012::new(&schema).expect("valid embedded schema")
});

pub fn validate_message(message: &serde_json::Value) -> bool {
    SCHEMA.is_valid(message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_schema_cases() {
        let fixtures: serde_json::Value =
            serde_json::from_str(include_str!("../../fixtures/control.json")).unwrap();
        for case in fixtures.as_array().unwrap() {
            assert_eq!(
                validate_message(&case["message"]),
                case["valid"].as_bool().unwrap(),
                "{}",
                case["name"]
            );
        }
    }
}
