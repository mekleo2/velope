import { currentSalt } from "@/lib/server/salt";

export async function GET() {
  try {
    const salt = await currentSalt();
    return Response.json({ salt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the current salt";
    return Response.json({ message }, { status: 502 });
  }
}
