import type { Metadata } from "next";
import { CrewView } from "@/components/crew-view";

export const metadata: Metadata = {
  title: "Work timings · Chhaanv",
  robots: { index: false },
};

export default async function CrewPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let decoded = code;
  try {
    decoded = decodeURIComponent(code);
  } catch {
    /* a malformed escape: use it as it came, the lookup will simply not find it */
  }
  return <CrewView code={decoded.slice(0, 64)} />;
}
