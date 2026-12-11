#![deny(unsafe_op_in_unsafe_fn)]

#[cfg(not(windows))]
compile_error!("The P2 Vetra host currently supports Windows only");

mod control;
mod job;
mod supervisor;
#[cfg(feature = "update-integrity")]
pub mod update_integrity;

pub use control::{Assistant, Build, Ready, StartupStage};
pub use supervisor::{
    ExportItem, ExportItemState, Failure, Launch, MAX_EXPORT_ITEMS, Status, Supervisor, Timing,
};
