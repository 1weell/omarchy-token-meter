const EDITABLE_TAGS = /^(INPUT|SELECT|TEXTAREA)$/;
const NON_EDITING_INPUT_TYPES = /^(checkbox|radio|button|submit|reset)$/i;

export function shouldPauseAutoRefresh(activeElement) {
  if (!activeElement || !EDITABLE_TAGS.test(activeElement.tagName || "")) {
    return false;
  }
  if (activeElement.tagName === "INPUT" && NON_EDITING_INPUT_TYPES.test(activeElement.type || "")) {
    return false;
  }
  return true;
}
