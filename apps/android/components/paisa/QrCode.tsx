import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { qrMatrix, qrPath } from "@/lib/paisa/upi/qr";
import { qrInk } from "@/lib/theme";

const QR_MARGIN = 4;

/** A QR code drawn on the phone. Always black on white, whatever the appearance, so every scanner reads it. */
export function QrCode({ value, label, svgRef, size = 220 }: { value: string; label: string; svgRef?: React.RefObject<Svg | null>; size?: number }) {
  const matrix = qrMatrix(value);
  const box = matrix.length + QR_MARGIN * 2;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} className="items-center">
      <Svg ref={svgRef} width={size} height={size} viewBox={`0 0 ${box} ${box}`}>
        <Rect width={box} height={box} fill={qrInk.paper} />
        <Path d={qrPath(matrix, QR_MARGIN)} fill={qrInk.ink} />
      </Svg>
    </View>
  );
}
