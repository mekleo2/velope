import { ImageResponse } from "next/og";

export const alt = "Velope — Private spending pockets on BNB Smart Chain";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          background: "#090A0B",
          color: "#F4F4F5",
          padding: "72px",
        }}
      >
        <div
          style={{
            width: 128,
            height: 128,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#0E1012",
            border: "1px solid rgba(212,175,106,0.45)",
            borderRadius: 28,
            marginRight: 40,
          }}
        >
          <div
            style={{
              width: 72,
              height: 52,
              display: "flex",
              border: "4px solid #D4AF6A",
              borderRadius: 6,
            }}
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 92, lineHeight: 1, fontFamily: "Georgia, serif", letterSpacing: "-0.03em" }}>Velope</div>
          <div style={{ marginTop: 18, fontSize: 32, color: "#949BA4" }}>Private spending pockets on BNB Smart Chain</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
