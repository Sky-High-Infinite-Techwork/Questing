// One locked place that the phone and the contact's page are both tested against, so they always agree.

/**
 * The link is /trip/<view code>#<key>, both 32 bytes as base64url. A browser never sends what comes
 * after the #, so the server can't read a place. The box is base64url of a 12-byte nonce, the place as
 * JSON locked with AES-256-GCM, and the 16-byte tag. The nonce is random and new for every box. The
 * extra data that must match is "questing-trip-v1:<view code>:<box number>". These bytes are made up.
 */
export const tripBoxExample = {
  link: "/trip/ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  boxNumber: 7,
  box: "yMnKy8zNzs_Q0dLTaloNuvKlj1UQWT2EKjTFI9Ky2oQmB8dKisBPlL70idPhvRuWvCYZmAbTZsbTdHSSvtJimr48xTw5aiP0xRMzHvzdlnQXeg_xvcxjXLOuiO00Va8YCI5BEyz1iofOXh7SkefRneYaiBh5MC-I",
  place: {
    latitude: 42.7256,
    longitude: -110.9324,
    /** In meters. */
    accuracy: 12,
    readAt: "2027-01-04T19:00:00.000Z",
  },
} as const;
