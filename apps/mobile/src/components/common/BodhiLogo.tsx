import React from "react";
import Svg, { Path } from "react-native-svg";
import { useBodhiTheme } from "../../state/ThemeContext";

export function BodhiLogo({ size = 28 }: { size?: number }) {
  const { mode } = useBodhiTheme();
  const isDark = mode === "dark";

  const leftLeafFill = isDark ? "#7EA390" : "#577562";
  const rightLeafFill = isDark ? "#608472" : "#435F4E";
  const veinFill = isDark ? "#E6D9BE" : "#DDD0B4";

  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      {/* Left half of the Bodhi leaf */}
      <Path
        d="M32 6 C30 14 25 18 20 22.5 C13.5 28.5 10.5 36.5 13.5 44 C15.8 49.8 22.4 52.4 28.4 49.8 C30 49 31.2 47.8 32 46.5 Z"
        fill={leftLeafFill}
      />
      {/* Right half of the Bodhi leaf */}
      <Path
        d="M32 6 C34 14 39 18 44 22.5 C50.5 28.5 53.5 36.5 50.5 44 C48.2 49.8 41.6 52.4 35.6 49.8 C34 49 32.8 47.8 32 46.5 Z"
        fill={rightLeafFill}
      />
      {/* Dark stem edge */}
      <Path
        d="M32.4 45.5 C32.4 51 31.7 55 30.3 57.5 L32 57.5 C33.4 54.8 34 50.5 33.7 45.5 Z"
        fill={rightLeafFill}
      />
      {/* Warm sand central vein & stem */}
      <Path
        d="M32 19 C32.5 29.5 32.8 40 32.3 47.5 C32 52 31 55.4 29.4 57.5 L30.7 57.5 C32 55.2 33 51.5 33.2 47.2 C33.4 39.8 32.7 29.2 32 19 Z"
        fill={veinFill}
      />
    </Svg>
  );
}
