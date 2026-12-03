import { Page } from "@/components/ui";
import { NewAccountForm } from "./form";
export default function NewAccount() {
  return <Page sub="This saves the account and its first agent. It doesn't buy a number or build the agent in Cartesia." title="Add account"><NewAccountForm /></Page>;
}
