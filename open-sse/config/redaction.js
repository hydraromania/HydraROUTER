// Credential-bearing names used by observability redaction.
// Keep this list centralized: request logs and other diagnostic sinks must use
// the same policy instead of each maintaining a slightly different blacklist.

export const REDACTED_VALUE = "[REDACTED]";

// Exact header names that carry credentials or session material.
export const SENSITIVE_HEADER_NAMES = Object.freeze([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "apikey",
  "api-key",
  "x-api-key",
  "x-goog-api-key",
  "x-amz-security-token",
  "x-client-secret",
  "x-litellm-api-key",
  "token",
  "secret",
]);

// Header suffixes that identify provider/client-specific credential headers.
export const SENSITIVE_HEADER_SUFFIXES = Object.freeze([
  "-api-key",
  "-apikey",
  "-auth-token",
  "-access-token",
  "-refresh-token",
  "-id-token",
  "-session-token",
  "-client-secret",
  "-security-token",
  "-subscription-key",
  "-secret-key",
  "-private-key",
  "-encryption-key",
  "-signing-key",
  "-access-key",
  "-access-key-id",
  "-credential",
  "-password",
  "-secret",
  "-token",
]);

// Structured body fields that commonly contain credentials. Values are matched
// after lower-casing and removing separators (api_key and apiKey normalize the
// same way).
export const SENSITIVE_FIELD_NAMES = Object.freeze([
  "authorization",
  "proxyauthorization",
  "auth",
  "cookie",
  "setcookie",
  "credentials",
  "password",
  "passwd",
  "passphrase",
  "secret",
  "secretkey",
  "clientsecret",
  "privatekey",
  "accesskey",
  "accesskeyid",
  "encryptionkey",
  "signingkey",
  "token",
  "jwt",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "apikey",
  "subscriptionkey",
]);

export const SENSITIVE_FIELD_SUFFIXES = Object.freeze([
  "apikey",
  "authtoken",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "clientsecret",
  "privatekey",
  "secretkey",
  "accesskey",
  "accesskeyid",
  "encryptionkey",
  "signingkey",
  "password",
  "passphrase",
  "credential",
  "credentials",
  "secret",
  "token",
]);

// URL query parameters that may carry an API key, OAuth code, or signature.
export const SENSITIVE_QUERY_PARAM_NAMES = Object.freeze([
  "key",
  "api_key",
  "apikey",
  "access_token",
  "auth",
  "authorization",
  "client_secret",
  "code",
  "password",
  "secret",
  "signature",
  "sig",
  "token",
  "awsaccesskeyid",
  "googleaccessid",
  "subscription_key",
]);

export const SENSITIVE_QUERY_PARAM_SUFFIXES = Object.freeze([
  "apikey",
  "authtoken",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "clientsecret",
  "privatekey",
  "encryptionkey",
  "signingkey",
  "accesskey",
  "accesskeyid",
  "password",
  "passphrase",
  "signature",
  "credential",
  "credentials",
  "secret",
  "token",
]);

// Regex fragments for credential-shaped labels in free-form diagnostic text.
// They intentionally accept snake_case, kebab-case, camelCase, and spaced
// spellings (for example api_key, api-key, apiKey, and "api key").
export const SENSITIVE_TEXT_LABELS = Object.freeze([
  "api[-_ ]?key",
  "access[-_ ]?token",
  "refresh[-_ ]?token",
  "id[-_ ]?token",
  "session[-_ ]?token",
  "auth[-_ ]?token",
  "token",
  "jwt",
  "client[-_ ]?secret",
  "private[-_ ]?key",
  "secret[-_ ]?key",
  "access[-_ ]?key(?:[-_ ]?id)?",
  "encryption[-_ ]?key",
  "signing[-_ ]?key",
  "password",
  "passwd",
  "passphrase",
  "secret",
  "credentials?",
  "authorization",
  "proxy[-_ ]?authorization",
  "auth",
  "code",
  "signature",
  "sig",
  "set[-_ ]?cookie",
  "cookie",
  "subscription[-_ ]?key",
]);
