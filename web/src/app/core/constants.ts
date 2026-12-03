export const API_BASE_URL = "/api";
export const HEALTH_URL = `${API_BASE_URL}/health`;
export const POLICIES_URL = `${API_BASE_URL}/policies`;
export const POLICY_SYNC_URL = `${API_BASE_URL}/policies/sync`;
export const AUDIT_RESOURCE_TYPES_URL = `${API_BASE_URL}/audit/resource-types`;
export const AZURE_RESOURCES_URL = `${API_BASE_URL}/azure/resources`;
export const RESOURCES_URL = `${API_BASE_URL}/resources`;
export const AUDIT_URL = `${API_BASE_URL}/audit`;
export const AUDIT_RUNS_URL = `${API_BASE_URL}/audit/runs`;

export const HEALTH_POLL_INTERVAL_MS = 15000;
export const TOAST_DURATION_MS = 2800;
export const OPA_ENDPOINT_LABEL = "localhost:8181";

export const MONACO_BASE_PATH = "assets/monaco";
export const MONACO_VS_PATH = `${MONACO_BASE_PATH}/vs`;
export const MONACO_LOADER_PATH = `${MONACO_VS_PATH}/loader.js`;
export const MONACO_EDITOR_MODULE = "vs/editor/editor.main";
export const REGO_LANGUAGE_ID = "rego";
export const EDITOR_THEME_ID = "policylens-fluent-dark";
export const EDITOR_MARKER_OWNER = "opa";
export const EDITOR_FONT_SIZE = 14;
export const EDITOR_LINE_HEIGHT = 22;
export const EDITOR_TAB_SIZE = 4;
export const EDITOR_PADDING = 12;
export const EDITOR_FONT_FAMILY = 'Consolas, "Cascadia Mono", "Courier New", monospace';

export const SEVERITY_HIGH = "High" as const;
export const SEVERITY_MEDIUM = "Medium" as const;
export const SEVERITY_LOW = "Low" as const;
export const SEVERITY_ORDER = [SEVERITY_HIGH, SEVERITY_MEDIUM, SEVERITY_LOW] as const;

export const AUDIT_STEP_TYPE = 1;
export const AUDIT_STEP_RESOURCES = 2;
export const AUDIT_STEP_REVIEW = 3;

export const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024;

export const RELOAD_OPA_SUCCESS_MESSAGE = "Policies reloaded from OPA";
export const COPY_SUCCESS_MESSAGE = "Copied to clipboard";
export const GENERIC_API_ERROR_MESSAGE = "Could not reach the PolicyLens API";
