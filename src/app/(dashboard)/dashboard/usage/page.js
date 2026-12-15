import UsagePageClient from "./UsagePageClient";

export const metadata = {
  title: "Usage & Analytics - HydraROUTER",
  description: "Monitor API request volume, token usage, and cost estimations",
};

export default function UsagePage() {
  return <UsagePageClient />;
}
