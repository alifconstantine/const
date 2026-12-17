#![cfg(windows)]

use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationElement,
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern,
    IUIAutomationTogglePattern, IUIAutomationValuePattern, TreeScope_Subtree,
    UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId, UIA_ButtonControlTypeId,
    UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId, UIA_ControlTypePropertyId,
    UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_ExpandCollapsePatternId,
    UIA_HyperlinkControlTypeId, UIA_InvokePatternId, UIA_IsEnabledPropertyId,
    UIA_IsPasswordPropertyId, UIA_LegacyIAccessiblePatternId, UIA_ListItemControlTypeId,
    UIA_MenuItemControlTypeId, UIA_NamePropertyId, UIA_ProcessIdPropertyId,
    UIA_RadioButtonControlTypeId, UIA_SelectionItemPatternId, UIA_SliderControlTypeId,
    UIA_SpinnerControlTypeId, UIA_TabItemControlTypeId, UIA_TogglePatternId,
    UIA_TreeItemControlTypeId, UIA_ValuePatternId,
};
use windows::core::BSTR;

use crate::probe;
use crate::protocol::UiaElementOutput;

const DEFAULT_MAX_NODES: usize = 1200;
const MAX_DEPTH: usize = 30;

fn err(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("uia: {what}: {e}")
}

fn role_name(control_type: i32) -> &'static str {
    if control_type == UIA_ButtonControlTypeId.0 {
        "button"
    } else if control_type == UIA_EditControlTypeId.0 {
        "edit"
    } else if control_type == UIA_HyperlinkControlTypeId.0 {
        "link"
    } else if control_type == UIA_CheckBoxControlTypeId.0 {
        "checkbox"
    } else if control_type == UIA_RadioButtonControlTypeId.0 {
        "radio"
    } else if control_type == UIA_ComboBoxControlTypeId.0 {
        "combobox"
    } else if control_type == UIA_TabItemControlTypeId.0 {
        "tab"
    } else if control_type == UIA_MenuItemControlTypeId.0 {
        "menuitem"
    } else if control_type == UIA_ListItemControlTypeId.0 {
        "listitem"
    } else if control_type == UIA_TreeItemControlTypeId.0 {
        "treeitem"
    } else if control_type == UIA_SliderControlTypeId.0 {
        "slider"
    } else if control_type == UIA_SpinnerControlTypeId.0 {
        "spinner"
    } else if control_type == UIA_DocumentControlTypeId.0 {
        "document"
    } else {
        "other"
    }
}

fn is_interactive_role(role: &str) -> bool {
    !matches!(role, "other")
}

struct StoredElement {
    el: IUIAutomationElement,
    is_password: bool,
    role: &'static str,
}

pub struct WinUia {
    uia: IUIAutomation,
    cache: IUIAutomationCacheRequest,
    stored: Vec<StoredElement>,
}

impl WinUia {
    pub fn new() -> Result<Self, String> {
        unsafe {
            let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .map_err(err("CUIAutomation"))?;
            let cache = uia.CreateCacheRequest().map_err(err("CreateCacheRequest"))?;
            for prop in [
                UIA_BoundingRectanglePropertyId,
                UIA_ProcessIdPropertyId,
                UIA_ControlTypePropertyId,
                UIA_NamePropertyId,
                UIA_IsEnabledPropertyId,
                UIA_AutomationIdPropertyId,
                UIA_IsPasswordPropertyId,
            ] {
                cache.AddProperty(prop).map_err(err("AddProperty"))?;
            }
            cache
                .SetTreeScope(TreeScope_Subtree)
                .map_err(err("SetTreeScope"))?;
            cache
                .SetTreeFilter(&uia.ControlViewCondition().map_err(err("ControlViewCondition"))?)
                .map_err(err("SetTreeFilter"))?;
            Ok(Self {
                uia,
                cache,
                stored: Vec::new(),
            })
        }
    }

    pub fn snapshot(
        &mut self,
        max_nodes: Option<usize>,
        include_values: bool,
        private_pid: Option<u32>,
        exclude_pid: Option<u32>,
        target_hwnd_opt: Option<isize>,
    ) -> Result<Vec<UiaElementOutput>, String> {
        self.stored.clear();
        let limit = max_nodes.unwrap_or(DEFAULT_MAX_NODES).clamp(16, 3000);
        let target_hwnd = if let Some(raw_hwnd) = target_hwnd_opt.filter(|h| *h != 0) {
            let (owner_pid, resolved) = probe::owner_of(probe::hwnd(raw_hwnd));
            if private_pid.is_some_and(|p| p == owner_pid) {
                return Err("uia: target window is masked as private".into());
            }
            resolved
        } else if let Some(entry) = probe::active_target_window(exclude_pid, private_pid) {
            probe::owner_of(probe::hwnd(entry.hwnd)).1
        } else {
            return Ok(Vec::new());
        };

        let root = unsafe {
            self.uia
                .ElementFromHandleBuildCache(probe::hwnd(target_hwnd), &self.cache)
        }
        .map_err(err("ElementFromHandleBuildCache"))?;

        let mut out = Vec::new();
        self.walk(&root, false, 0, limit, include_values, &mut out);
        Ok(out)
    }

    fn walk(
        &mut self,
        el: &IUIAutomationElement,
        under_password: bool,
        depth: usize,
        limit: usize,
        include_values: bool,
        out: &mut Vec<UiaElementOutput>,
    ) {
        if out.len() >= limit || self.stored.len() >= 4096 {
            return;
        }
        unsafe {
            let ctype = el.CachedControlType().map(|c| c.0).unwrap_or(0);
            let is_password = el
                .CachedIsPassword()
                .map(|b| b.as_bool())
                .unwrap_or(true);
            let secret = under_password || is_password;
            let role = role_name(ctype);
            let name = el.CachedName().map(|s| s.to_string()).unwrap_or_default();
            let auto_id = el
                .CachedAutomationId()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let enabled = el.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(false);
            let rect_raw = el.CachedBoundingRectangle().unwrap_or_default();
            let w = rect_raw.right - rect_raw.left;
            let h = rect_raw.bottom - rect_raw.top;

            if is_interactive_role(role) && w > 0 && h > 0 && (!name.is_empty() || !auto_id.is_empty() || role == "edit") {
                let handle = self.stored.len();
                let value = if include_values && !secret && matches!(role, "edit" | "combobox") {
                    el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                        .ok()
                        .and_then(|p| p.CurrentValue().ok())
                        .map(|v| {
                            let s = v.to_string();
                            if s.chars().count() > 200 {
                                format!("{}...", s.chars().take(200).collect::<String>())
                            } else {
                                s
                            }
                        })
                } else {
                    None
                };

                self.stored.push(StoredElement {
                    el: el.clone(),
                    is_password: secret,
                    role,
                });
                out.push(UiaElementOutput {
                    handle,
                    role: role.to_string(),
                    name,
                    automation_id: auto_id,
                    rect: [rect_raw.left, rect_raw.top, w, h],
                    enabled,
                    value,
                    patterns: Vec::new(),
                });
            }

            if depth < MAX_DEPTH
                && out.len() < limit
                && let Ok(children) = el.GetCachedChildren()
            {
                let count = children.Length().unwrap_or(0);
                for i in 0..count {
                    if out.len() >= limit {
                        break;
                    }
                    if let Ok(child) = children.GetElement(i) {
                        self.walk(&child, secret, depth + 1, limit, include_values, out);
                    }
                }
            }
        }
    }

    pub fn act(
        &self,
        handle: usize,
        action: &str,
        text: Option<&str>,
        allow_focus: bool,
    ) -> Result<&'static str, String> {
        let entry = self
            .stored
            .get(handle)
            .ok_or_else(|| format!("uia: stale or invalid handle {handle}"))?;

        if entry.is_password {
            return Err("uia: refused action on password element".into());
        }

        unsafe {
            match action {
                "invoke" => {
                    if let Ok(p) = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                    {
                        p.Invoke().map_err(err("Invoke"))?;
                        return Ok("invoked");
                    }
                    if let Ok(p) = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                    {
                        p.Toggle().map_err(err("Toggle"))?;
                        return Ok("toggled");
                    }
                    if let Ok(p) = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                            UIA_SelectionItemPatternId,
                        )
                    {
                        p.Select().map_err(err("Select"))?;
                        return Ok("selected");
                    }
                    if let Ok(p) = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(
                            UIA_LegacyIAccessiblePatternId,
                        )
                    {
                        p.DoDefaultAction().map_err(err("DoDefaultAction"))?;
                        return Ok("legacy_default_action");
                    }
                    Err(format!("uia: element ({}) has no invoke/toggle/select pattern", entry.role))
                }
                "toggle" => {
                    let p = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                        .map_err(err("TogglePattern"))?;
                    p.Toggle().map_err(err("Toggle"))?;
                    Ok("toggled")
                }
                "select" => {
                    let p = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                            UIA_SelectionItemPatternId,
                        )
                        .map_err(err("SelectionItemPattern"))?;
                    p.Select().map_err(err("Select"))?;
                    Ok("selected")
                }
                "expand" => {
                    let p = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                            UIA_ExpandCollapsePatternId,
                        )
                        .map_err(err("ExpandCollapsePattern"))?;
                    p.Expand().map_err(err("Expand"))?;
                    Ok("expanded")
                }
                "collapse" => {
                    let p = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                            UIA_ExpandCollapsePatternId,
                        )
                        .map_err(err("ExpandCollapsePattern"))?;
                    p.Collapse().map_err(err("Collapse"))?;
                    Ok("collapsed")
                }
                "set_value" => {
                    let value = text.unwrap_or("");
                    let p = entry
                        .el
                        .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                        .map_err(err("ValuePattern"))?;
                    if p.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(true) {
                        return Err("uia: field is read-only".into());
                    }
                    p.SetValue(&BSTR::from(value)).map_err(err("SetValue"))?;
                    Ok("value_set")
                }
                "focus" => {
                    if !allow_focus {
                        return Err("uia: focus disabled in background mode".into());
                    }
                    entry.el.SetFocus().map_err(err("SetFocus"))?;
                    Ok("focused")
                }
                other => Err(format!("uia: unknown action '{other}'")),
            }
        }
    }
}
