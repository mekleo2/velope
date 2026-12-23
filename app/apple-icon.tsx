import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#090A0B",
        }}
      >
        <div
          style={{
            width: 112,
            height: 84,
            display: "flex",
            border: "6px solid #D4AF6A",
            borderRadius: 8,
            position: "relative",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 18,
              left: 16,
              width: 68,
              height: 6,
              background: "#D4AF6A",
              transform: "rotate(24deg)",
              transformOrigin: "left center",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: 18,
              right: 16,
              width: 68,
              height: 6,
              background: "#D4AF6A",
              transform: "rotate(-24deg)",
              transformOrigin: "right center",
            }}
          />
        </div>
      </div>
    ),
    { ...size },
  );
}
