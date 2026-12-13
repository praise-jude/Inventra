// Manually maintained release manifest for the public /download page.
// Update this (newest entry first) whenever a new preview-profile EAS
// build is cut for public distribution — see royal-inventra/eas.json's
// "preview" profile (internal distribution, outputs a directly-installable
// .apk, unlike "production" which builds a Play-Store-only .aab).
export interface AppRelease {
  version: string;
  versionCode: number;
  apkUrl: string;
  releasedAt: string; // ISO date
  fileSizeMb: number;
  minAndroidVersion: string;
  releaseNotes: string[];
}

export const APP_RELEASES: AppRelease[] = [
  {
    version: "1.0.0",
    versionCode: 27,
    // Hosted on our own server: Expo's artifact links expire, which is how the last download broke.
    apkUrl: "https://ewah.royalmancloud.com/app/Royal-Inventra-1.0.0-27.apk",
    releasedAt: "2026-12-13",
    fileSizeMb: 126,
    minAndroidVersion: "7.0",
    releaseNotes: ["Sell with no network: sales wait on the phone and send when it's back", "Supply Records: record supplier deliveries with automatic stock updates", "Manager approval workflow scoped to the invitee's branch"],
  },
];

export function getLatestRelease(): AppRelease {
  return APP_RELEASES[0];
}
