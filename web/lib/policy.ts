import { createHash } from 'node:crypto';

/** Format identifier embedded in every signed policy envelope. The DPC rejects anything else. */
export const POLICY_FORMAT = 'rainha-dpc.policy/v1';

const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const MAX_LIST = 500;
const MAX_URL_LENGTH = 2048;

/** Every field the DPC understands. Unknown fields are rejected so typos never silently do nothing. */
export const POLICY_FIELDS: readonly string[] = Object.freeze([
  'allowedPackages',
  'blockUnlistedApps',
  'kioskMode',
  'disableStatusBar',
  'restrictSystemSettings',
  'allowLocalChanges',
  'autoUpdateApp',
  'checkinIntervalMinutes',
  'chrome'
]);

export const CHROME_FIELDS: readonly string[] = Object.freeze(['homepage', 'blocklist', 'allowlist', 'disableIncognito']);

export type Policy = {
  allowedPackages: string[];
  blockUnlistedApps: boolean;
  kioskMode: boolean;
  disableStatusBar: boolean;
  restrictSystemSettings: boolean;
  allowLocalChanges: boolean;
  autoUpdateApp: boolean;
  checkinIntervalMinutes: number;
  chrome: { homepage: string; blocklist: string[]; allowlist: string[]; disableIncognito: boolean };
};

export class ValidationError extends Error {
  status = 400;
  errors: string[];

  constructor(errors: string[] | string) {
    super(Array.isArray(errors) ? errors.join('; ') : String(errors));
    this.name = 'ValidationError';
    this.errors = Array.isArray(errors) ? errors : [String(errors)];
  }
}

/** The global default policy applied to every device that has no override. */
/** Apps liberados por padrão: coletor RSCJA, InfoWedge e o launcher do sistema. */
export const DEFAULT_ALLOWED_PACKAGES = ['com.android.launcher3', 'com.rscja.infowedge', 'com.rscja.scanner'] as const;

export function defaultPolicy(): Policy {
  return {
    allowedPackages: [...DEFAULT_ALLOWED_PACKAGES],
    blockUnlistedApps: true,
    kioskMode: true,
    disableStatusBar: true,
    restrictSystemSettings: true,
    allowLocalChanges: false,
    autoUpdateApp: true,
    checkinIntervalMinutes: 15,
    chrome: {
      homepage: '',
      blocklist: [],
      allowlist: [],
      disableIncognito: true
    }
  };
}

export function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Canonical JSON: object keys sorted recursively, no whitespace. Used for hashing and signing. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Validates a complete policy document and returns a normalized copy with every default filled in.
 * Throws ValidationError listing every problem found.
 */
export function normalizePolicy(input: unknown): Policy {
  if (!isPlainObject(input)) throw new ValidationError(['policy must be a JSON object']);
  const errors: string[] = [];
  const out = defaultPolicy();

  for (const key of Object.keys(input)) {
    if (!POLICY_FIELDS.includes(key)) errors.push(`unknown policy field "${key}"`);
  }

  if ('allowedPackages' in input) {
    const list = input.allowedPackages;
    if (!Array.isArray(list)) {
      errors.push('allowedPackages must be an array of package names');
    } else if (list.length > MAX_LIST) {
      errors.push(`allowedPackages can contain at most ${MAX_LIST} entries`);
    } else {
      const packages = new Set<string>();
      list.forEach((item, index) => {
        if (typeof item !== 'string' || !PACKAGE_RE.test(item.trim())) {
          errors.push(`allowedPackages[${index}] is not a valid Android package name`);
        } else {
          packages.add(item.trim());
        }
      });
      out.allowedPackages = [...packages].sort();
    }
  }

  for (const key of ['blockUnlistedApps', 'kioskMode', 'disableStatusBar', 'restrictSystemSettings', 'allowLocalChanges', 'autoUpdateApp'] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') errors.push(`${key} must be true or false`);
      else out[key] = input[key];
    }
  }

  if ('checkinIntervalMinutes' in input) {
    const value = input.checkinIntervalMinutes;
    if (!Number.isInteger(value) || value < 15 || value > 1440) {
      errors.push('checkinIntervalMinutes must be an integer between 15 and 1440');
    } else {
      out.checkinIntervalMinutes = value;
    }
  }

  if ('chrome' in input) {
    const chrome = input.chrome;
    if (!isPlainObject(chrome)) {
      errors.push('chrome must be an object');
    } else {
      for (const key of Object.keys(chrome)) {
        if (!CHROME_FIELDS.includes(key)) errors.push(`unknown chrome field "${key}"`);
      }
      if ('homepage' in chrome) {
        const homepage = chrome.homepage;
        if (typeof homepage !== 'string' || homepage.length > MAX_URL_LENGTH) {
          errors.push('chrome.homepage must be a string');
        } else if (homepage.trim() !== '' && !/^https:\/\/\S+$/i.test(homepage.trim())) {
          errors.push('chrome.homepage must be an https:// URL or empty');
        } else {
          out.chrome.homepage = homepage.trim();
        }
      }
      for (const key of ['blocklist', 'allowlist'] as const) {
        if (!(key in chrome)) continue;
        const list = chrome[key];
        if (!Array.isArray(list)) {
          errors.push(`chrome.${key} must be an array of URL patterns`);
          continue;
        }
        if (list.length > MAX_LIST) {
          errors.push(`chrome.${key} can contain at most ${MAX_LIST} entries`);
          continue;
        }
        const patterns = new Set<string>();
        list.forEach((item, index) => {
          if (typeof item !== 'string' || item.trim() === '' || item.length > MAX_URL_LENGTH || /[\u0000-\u001f]/.test(item)) {
            errors.push(`chrome.${key}[${index}] is not a valid URL pattern`);
          } else {
            patterns.add(item.trim());
          }
        });
        out.chrome[key] = [...patterns];
      }
      if ('disableIncognito' in chrome) {
        if (typeof chrome.disableIncognito !== 'boolean') errors.push('chrome.disableIncognito must be true or false');
        else out.chrome.disableIncognito = chrome.disableIncognito;
      }
    }
  }

  if (errors.length > 0) throw new ValidationError(errors);
  return out;
}

/** Stable short fingerprint of a normalized policy. Devices report it back so the server knows what they run. */
export function policyRevision(policy: Policy): string {
  return createHash('sha256').update(canonicalJson(policy)).digest('hex').slice(0, 24);
}

/**
 * Removes null leaves from an override document (JSON merge-patch semantics: null means "inherit").
 * Returns a new object; arrays and primitives are kept as-is.
 */
export function stripNulls(value: any): any {
  if (!isPlainObject(value)) return value;
  const out: Record<string, any> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null) continue;
    out[key] = isPlainObject(item) ? stripNulls(item) : item;
  }
  return out;
}

/** Deep merge where objects merge recursively and every other value (arrays included) replaces. */
export function mergeOverride(base: any, override: any): any {
  if (!isPlainObject(override)) return base;
  const out = isPlainObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) out[key] = mergeOverride(out[key], value);
    else out[key] = value;
  }
  return out;
}

/** Computes the policy a device must enforce: global policy with its override applied, then validated. */
export function effectivePolicy(globalPolicy: Policy, override: Record<string, any> = {}): Policy {
  return normalizePolicy(mergeOverride(globalPolicy, stripNulls(override)));
}

/** Validates an override document in the context of the global policy. Returns the cleaned override. */
export function validateOverride(globalPolicy: Policy, override: unknown): Record<string, any> {
  if (!isPlainObject(override)) throw new ValidationError(['override must be a JSON object']);
  const cleaned = stripNulls(override);
  // Throws if the merged result is invalid, which catches bad keys and values in the override itself.
  effectivePolicy(globalPolicy, cleaned);
  return cleaned;
}
