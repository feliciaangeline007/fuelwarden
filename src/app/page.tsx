import Dashboard from "@/components/Dashboard";

// A server component that only renders the client-side control room. The
// stream processor runs in the browser; investigations go to /api/investigate.
export default function Home() {
  return <Dashboard />;
}
