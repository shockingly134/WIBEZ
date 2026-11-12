import { Platform, useWindowDimensions } from "react-native";

/** Window width, not device identity, drives split-screen and tablet layouts. */
export function useAdaptiveLayout() {
  const { width, height, fontScale } = useWindowDimensions();
  const compactRail = Platform.OS !== "ios" && width >= 740 && height < 500 && fontScale < 1.6;
  const rail = (width >= 1000 && fontScale < 1.6) || compactRail;
  const railWidth = compactRail ? 88 : 224;
  const available = width - (rail ? railWidth : 0);
  return {
    rail,
    compactRail,
    railWidth,
    short: height < 500,
    width,
    height,
    compact: available < 600,
    columns: available >= 740 && fontScale < 1.6 ? 2 : 1,
    split: available >= 900 && fontScale < 1.6,
    gutter: available < 600 ? 20 : 32,
    contentWidth: Math.min(available, 1180),
  };
}
