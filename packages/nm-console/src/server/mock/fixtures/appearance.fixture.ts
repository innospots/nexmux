/**
 * Initial Pactor appearance & navigation document (structural defaults).
 * Kept as plain JSON so the mock server does not depend on Pactor client packages.
 */
export function createAppearanceFixture(): unknown {
  return {
    schemaVersion: 1,
    appearance: {
      colorMode: 'system',
      theme: null,
      density: 'default',
      font: {
        family: 'system',
        scale: 'default'
      }
    },
    navigation: {}
  }
}
