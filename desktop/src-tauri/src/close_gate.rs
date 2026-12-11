use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};

pub(crate) const SAVE_DEADLINE: Duration = Duration::from_secs(12);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub(crate) enum CloseView {
    Idle,
    Saving { ticket: u32 },
    Blocked { ticket: u32 },
    TimedOut { ticket: u32 },
    Draining,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum CloseDecision {
    Saved,
    Blocked,
    Cancelled,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CloseAction {
    Wait,
    DestroyWindow,
    DrainWorkspace,
}

pub(crate) struct WorkspaceWindows {
    gates: HashMap<String, CloseGate>,
    next_window: u32,
    draining: bool,
}

impl Default for WorkspaceWindows {
    fn default() -> Self {
        Self {
            gates: HashMap::from([("main".into(), CloseGate::default())]),
            next_window: 1,
            draining: false,
        }
    }
}

impl WorkspaceWindows {
    #[cfg(feature = "windows-release")]
    pub(crate) fn begin_update(&mut self, now: Instant) -> bool {
        if !self.all_idle(now) || self.gates.len() != 1 || !self.gates.contains_key("main") {
            return false;
        }
        self.draining = true;
        true
    }

    pub(crate) fn admit_canvas(&mut self, opener: &str) -> Option<String> {
        if !self.all_idle(Instant::now()) || !self.gates.contains_key(opener) {
            return None;
        }
        let label = format!("canvas-{}", self.next_window);
        self.next_window = self.next_window.checked_add(1)?;
        self.gates.insert(label.clone(), CloseGate::default());
        Some(label)
    }

    pub(crate) fn remove(&mut self, window: &str) {
        self.gates.remove(window);
    }

    pub(crate) fn all_idle(&mut self, now: Instant) -> bool {
        !self.draining
            && self
                .gates
                .values_mut()
                .all(|gate| gate.view(now) == CloseView::Idle)
    }

    pub(crate) fn view(&mut self, window: &str, now: Instant) -> Option<CloseView> {
        self.gates.get_mut(window).map(|gate| gate.view(now))
    }

    pub(crate) fn expose_workspace(&mut self, window: &str) -> bool {
        !self.draining
            && self
                .gates
                .get_mut(window)
                .is_some_and(CloseGate::expose_workspace)
    }

    pub(crate) fn request(&mut self, window: &str, now: Instant) -> CloseAction {
        let approved = !self.draining
            && self
                .gates
                .get_mut(window)
                .is_some_and(|gate| gate.request(now));
        self.action(approved)
    }

    pub(crate) fn resolve(
        &mut self,
        window: &str,
        ticket: u32,
        decision: CloseDecision,
        now: Instant,
    ) -> Result<CloseAction, &'static str> {
        let approved = self
            .gates
            .get_mut(window)
            .ok_or("untrusted_window")?
            .resolve(ticket, decision, now)?;
        Ok(self.action(approved))
    }

    fn action(&mut self, approved: bool) -> CloseAction {
        if !approved {
            CloseAction::Wait
        } else if self
            .gates
            .values()
            .all(|gate| gate.state == CloseView::Draining)
        {
            self.draining = true;
            CloseAction::DrainWorkspace
        } else {
            CloseAction::DestroyWindow
        }
    }
}

pub(crate) struct CloseGate {
    exposed: bool,
    next_ticket: u32,
    state: CloseView,
    deadline: Option<Instant>,
}

impl Default for CloseGate {
    fn default() -> Self {
        Self {
            exposed: false,
            next_ticket: 1,
            state: CloseView::Idle,
            deadline: None,
        }
    }
}

impl CloseGate {
    pub(crate) fn expose_workspace(&mut self) -> bool {
        if self.state == CloseView::Draining {
            return false;
        }
        self.exposed = true;
        true
    }

    pub(crate) fn view(&mut self, now: Instant) -> CloseView {
        if let CloseView::Saving { ticket } = self.state
            && self.deadline.is_some_and(|deadline| now >= deadline)
        {
            self.state = CloseView::TimedOut { ticket };
            self.deadline = None;
        }
        self.state
    }

    /// True only for the transition that authorizes Go to enter drain.
    pub(crate) fn request(&mut self, now: Instant) -> bool {
        if self.view(now) == CloseView::Draining {
            return false;
        }
        // Before serving bootstrap credentials this host cannot have editable UI.
        if !self.exposed {
            self.state = CloseView::Draining;
            return true;
        }
        if !matches!(self.state, CloseView::Saving { .. }) {
            let Some(next) = self.next_ticket.checked_add(1) else {
                return false;
            };
            self.state = CloseView::Saving {
                ticket: self.next_ticket,
            };
            self.next_ticket = next;
            self.deadline = Some(now + SAVE_DEADLINE);
        }
        false
    }

    pub(crate) fn resolve(
        &mut self,
        ticket: u32,
        decision: CloseDecision,
        now: Instant,
    ) -> Result<bool, &'static str> {
        match (self.view(now), decision) {
            (CloseView::Saving { ticket: active }, _) if active == ticket => {
                self.deadline = None;
                self.state = match decision {
                    CloseDecision::Saved => CloseView::Draining,
                    CloseDecision::Blocked => CloseView::Blocked { ticket },
                    CloseDecision::Cancelled => CloseView::Idle,
                };
                Ok(self.state == CloseView::Draining)
            }
            (
                CloseView::Blocked { ticket: active } | CloseView::TimedOut { ticket: active },
                CloseDecision::Cancelled,
            ) if active == ticket => {
                self.state = CloseView::Idle;
                Ok(false)
            }
            _ => Err("stale_close_ticket"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_requests_share_ticket_and_only_one_saved_reply_starts_drain() {
        let now = Instant::now();
        let mut gate = CloseGate::default();
        assert!(gate.expose_workspace());
        assert!(!gate.request(now));
        assert!(!gate.request(now));
        assert_eq!(gate.view(now), CloseView::Saving { ticket: 1 });
        assert_eq!(gate.resolve(1, CloseDecision::Saved, now), Ok(true));
        assert!(gate.resolve(1, CloseDecision::Saved, now).is_err());
        assert!(!gate.request(now));
        assert!(!gate.expose_workspace());
    }

    #[test]
    fn blocked_cancelled_and_expired_tickets_never_authorize_drain() {
        let now = Instant::now();
        let mut gate = CloseGate::default();
        gate.expose_workspace();
        gate.request(now);
        assert_eq!(gate.resolve(1, CloseDecision::Blocked, now), Ok(false));
        assert_eq!(gate.resolve(1, CloseDecision::Cancelled, now), Ok(false));
        gate.request(now);
        assert_eq!(gate.resolve(2, CloseDecision::Cancelled, now), Ok(false));
        assert!(gate.resolve(2, CloseDecision::Saved, now).is_err());
        gate.request(now);
        let expired = now + SAVE_DEADLINE;
        assert!(gate.resolve(3, CloseDecision::Saved, expired).is_err());
        assert_eq!(gate.view(expired), CloseView::TimedOut { ticket: 3 });
        gate.request(expired);
        assert!(gate.resolve(3, CloseDecision::Cancelled, expired).is_err());
        assert_eq!(gate.resolve(4, CloseDecision::Saved, expired), Ok(true));
    }

    #[test]
    fn startup_close_and_bootstrap_admission_are_exclusive() {
        let mut gate = CloseGate::default();
        assert!(gate.request(Instant::now()));
        assert!(!gate.expose_workspace());
    }

    #[test]
    fn only_the_last_approved_window_drains_the_shared_backend() {
        let now = Instant::now();
        let mut windows = WorkspaceWindows::default();
        assert!(windows.admit_canvas("other").is_none());
        let child = windows.admit_canvas("main").unwrap();
        assert!(windows.expose_workspace("main"));
        assert!(windows.expose_workspace(&child));
        assert_eq!(windows.request(&child, now), CloseAction::Wait);
        assert_eq!(windows.view("main", now), Some(CloseView::Idle));
        assert!(windows.admit_canvas("main").is_none());
        assert!(
            windows
                .resolve("main", 1, CloseDecision::Saved, now)
                .is_err()
        );
        assert_eq!(
            windows.resolve(&child, 1, CloseDecision::Saved, now),
            Ok(CloseAction::DestroyWindow)
        );
        assert!(!windows.expose_workspace(&child));
        windows.remove(&child);
        assert!(windows.all_idle(now));
        assert_eq!(windows.request("main", now), CloseAction::Wait);
        assert_eq!(
            windows.resolve("main", 1, CloseDecision::Saved, now),
            Ok(CloseAction::DrainWorkspace)
        );
        assert!(windows.admit_canvas("main").is_none());
    }
}
