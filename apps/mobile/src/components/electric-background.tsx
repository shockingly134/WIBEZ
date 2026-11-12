import { useId } from "react";
import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from "react-native-svg";
import { useTheme } from "./theme";

/** Shared static canvas; cards keep their own readable surface colors. */
export function ElectricBackground() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "_");
  const cyanId = `${id}-cyan`, violetId = `${id}-violet`;
  const { scheme } = useTheme();
  const dark = scheme === "dark";
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <LinearGradient
        colors={dark ? ["#091B30", "#123E66", "#38205F", "#0D0A14"] : ["#E3F5FC", "#DFEAFF", "#EEE2FF", "#F8F6FD"]}
        locations={[0, .34, .7, 1]}
        start={{ x: 0, y: 0 }} end={{ x: .9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg accessible={false} aria-hidden width="100%" height="100%" viewBox="0 0 600 1000" preserveAspectRatio="none">
        <Defs>
          <SvgGradient id={cyanId} x1="0%" y1="0%" x2="85%" y2="100%">
            <Stop offset="0" stopColor="#11C8F0" stopOpacity={dark ? .3 : .15} />
            <Stop offset=".65" stopColor="#2476F5" stopOpacity={dark ? .14 : .08} />
            <Stop offset="1" stopColor="#2476F5" stopOpacity="0" />
          </SvgGradient>
          <SvgGradient id={violetId} x1="100%" y1="0%" x2="10%" y2="100%">
            <Stop offset="0" stopColor="#8950F5" stopOpacity={dark ? .28 : .13} />
            <Stop offset="1" stopColor="#8950F5" stopOpacity="0" />
          </SvgGradient>
        </Defs>
        <Path d="M0 0 H600 V125 C420 85 355 405 0 490 Z" fill={`url(#${cyanId})`} />
        <Path d="M600 150 C300 210 460 570 0 660 V1000 H600 Z" fill={`url(#${violetId})`} />
      </Svg>
      <LinearGradient
        colors={dark ? ["#0D0A1400", "#0D0A14E8", "#0D0A14"] : ["#F8F6FD00", "#F8F6FDE8", "#F8F6FD"]}
        locations={[0, .86, 1]}
        start={{ x: 0, y: .45 }} end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
