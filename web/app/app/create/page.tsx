import { CreateForChain } from "@/components/app/create/CreateForChain";

export const metadata = { title: "Create · BALLAST" };

export default function CreatePage() {
  return (
    <div className="space-y-5">
      <h1 className="font-serif text-2xl font-semibold tracking-tight text-bone">Create a launch</h1>
      <CreateForChain />
    </div>
  );
}
