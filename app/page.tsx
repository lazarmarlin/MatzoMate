import { App } from "@/components/app";
import { rules } from "@/lib/rules";

// Built once per deployment, so a mistake in the ingredient list stops the build.
export default function Page() {
  return <App listSize={rules.length} />;
}
