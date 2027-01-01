// The folder boundaries from QUALITY.md. A broken boundary fails the lint.
/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      comment: "Files must not import each other in a loop.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "app-not-server",
      comment: "The phone app never imports server code. Share types through shared/.",
      severity: "error",
      from: { path: "^app/" },
      to: { path: "^server/" },
    },
    {
      name: "server-not-app",
      comment: "The server never imports phone app code. Share types through shared/.",
      severity: "error",
      from: { path: "^server/" },
      to: { path: "^app/" },
    },
    {
      name: "shared-stands-alone",
      comment: "shared/ is used by both sides, so it imports from neither.",
      severity: "error",
      from: { path: "^shared/" },
      to: { path: "^(app|server)/" },
    },
    {
      name: "screens-stay-apart",
      comment: "A section's screens do not import another section's screens.",
      severity: "error",
      from: { path: "^app/screens/([^/]+)/" },
      to: { path: "^app/screens/", pathNot: "^app/screens/$1/" },
    },
    {
      name: "map-library-stays-in-its-folder",
      comment: "Only the map's own folder uses the map library, so it can be changed in one place.",
      severity: "error",
      from: { pathNot: "^(app/screens/map/canvas/|node_modules/)" },
      to: { path: "^node_modules/@maplibre/maplibre-react-native/" },
    },
    {
      name: "server-sections-stay-apart",
      comment:
        "A server section does not import another section. The shared tools are the exceptions: outside services, the way to answer actions, timed jobs, notifications and files.",
      severity: "error",
      from: { path: "^server/src/([^/]+)/" },
      to: {
        path: "^server/src/[^/]+/",
        pathNot: "^server/src/($1|services|actions|jobs|notify|files)/",
      },
    },
    {
      name: "payments-controls-stay-in-tests",
      comment:
        "Only tests can make the pretend payments service fail. The rest uses choosePayments.",
      severity: "error",
      from: {
        pathNot:
          "^(tests/|server/src/services/payments/(payments|control-file|[^/]+\\.test)\\.ts$)",
      },
      to: { path: "^server/src/services/payments/(stand-in|control-file)\\.ts$" },
    },
    {
      name: "running-code-stays-in-its-folders",
      comment:
        "What runs for people lives in app/, server/ and shared/. Only test files import another one, such as tests/, which holds the fakes.",
      severity: "error",
      from: { path: "^(app|server|shared)/", pathNot: "\\.test\\.tsx?$" },
      to: { dependencyTypesNot: ["core"], pathNot: "^(app|server|shared|node_modules)/" },
    },
    {
      name: "test-files-stay-in-tests",
      comment: "A test file can hold fakes. Only other test files import one.",
      severity: "error",
      from: { path: "^(app|server|shared)/", pathNot: "\\.test\\.tsx?$" },
      to: { path: "^(app|server|shared)/.*\\.test\\.tsx?$" },
    },
    {
      name: "no-unresolved",
      comment: "Every import must point at a real file or an installed package.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(\\.next|\\.expo|dist|prisma/generated)/" },
    tsPreCompilationDeps: true,
  },
};
