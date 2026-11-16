import { Redirect, useLocalSearchParams } from "expo-router";
export default function NewExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={{ pathname: "/wallet/compose", params: { group_id: id } }} />;
}
