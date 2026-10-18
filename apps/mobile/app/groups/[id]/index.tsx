import { Redirect, useLocalSearchParams } from "expo-router";

export default function GroupEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/groups/${id}/chat`} />;
}
