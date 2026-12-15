import DashboardClientLoader from "./command-center/DashboardClientLoader";

export const metadata = {
  title: "Routing Command Center - HydraROUTER",
  description: "Real-time AI routing topology, request traces, provider health and usage metrics",
};

export default function DashboardPage() {
  return <DashboardClientLoader />;
}
