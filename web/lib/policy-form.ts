import type { Policy } from '@/lib/policy';
import { lines } from '@/lib/client';

/** Estado do formulário de política: listas como texto (uma por linha) e números como texto. */
export type PolicyForm = {
  allowed: string;
  blockUnlistedApps: boolean;
  kioskMode: boolean;
  disableStatusBar: boolean;
  restrictSystemSettings: boolean;
  allowLocalChanges: boolean;
  autoUpdateApp: boolean;
  interval: string;
  homepage: string;
  blocklist: string;
  allowlist: string;
  incognito: boolean;
};

export function toForm(policy: Policy): PolicyForm {
  return {
    allowed: policy.allowedPackages.join('\n'),
    blockUnlistedApps: policy.blockUnlistedApps,
    kioskMode: policy.kioskMode,
    disableStatusBar: policy.disableStatusBar,
    restrictSystemSettings: policy.restrictSystemSettings,
    allowLocalChanges: policy.allowLocalChanges,
    autoUpdateApp: policy.autoUpdateApp,
    interval: String(policy.checkinIntervalMinutes),
    homepage: policy.chrome.homepage,
    blocklist: policy.chrome.blocklist.join('\n'),
    allowlist: policy.chrome.allowlist.join('\n'),
    incognito: policy.chrome.disableIncognito
  };
}

export function fromForm(form: PolicyForm): Policy {
  return {
    allowedPackages: lines(form.allowed),
    blockUnlistedApps: form.blockUnlistedApps,
    kioskMode: form.kioskMode,
    disableStatusBar: form.disableStatusBar,
    restrictSystemSettings: form.restrictSystemSettings,
    allowLocalChanges: form.allowLocalChanges,
    autoUpdateApp: form.autoUpdateApp,
    checkinIntervalMinutes: Number(form.interval),
    chrome: {
      homepage: form.homepage.trim(),
      blocklist: lines(form.blocklist),
      allowlist: lines(form.allowlist),
      disableIncognito: form.incognito
    }
  };
}
