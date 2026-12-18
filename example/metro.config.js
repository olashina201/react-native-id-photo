const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const root = path.resolve(__dirname, '..')
const pkg = require('../package.json')

const config = getDefaultConfig(__dirname)

// Use the library from the repo root, as TypeScript source ("source" export),
// so edits show up without rebuilding lib/.
config.watchFolders = [...new Set([...(config.watchFolders ?? []), root])]
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  [pkg.name]: root,
}
config.resolver.unstable_conditionNames = [
  'source',
  ...(config.resolver.unstable_conditionNames ?? []),
]

module.exports = config
