// How the app is packed for a phone. It is Expo's own way, and also carries the map's letters, which are .pbf files.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push("pbf");
module.exports = config;
