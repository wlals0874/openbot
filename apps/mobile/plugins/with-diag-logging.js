const { withAppDelegate } = require("expo/config-plugins");
const { mergeContents } = require("@expo/config-plugins/build/utils/generateCode");

// Release builds drop React Native info logs. Keep them so idevicesyslog shows OBDIAG lines.
module.exports = (config) =>
  withAppDelegate(config, (mod) => {
    mod.modResults.contents = mergeContents({
      src: mod.modResults.contents,
      newSrc: "    RCTSetLogThreshold(RCTLogLevel.info)",
      tag: "openbot-diag-logging",
      anchor: /\) -> Bool \{/,
      offset: 1,
      comment: "//",
    }).contents;
    return mod;
  });
