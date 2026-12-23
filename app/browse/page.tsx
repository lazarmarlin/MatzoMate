import type { Metadata } from "next";
import { Browse } from "@/components/browse";

export const metadata: Metadata = {
  title: "No chametz found | Matzo Mate",
  description: "Browse products by category whose ingredients show no chametz.",
};

export default function Page() {
  return <Browse />;
}
