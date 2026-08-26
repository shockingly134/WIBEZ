import { Redirect } from "expo-router";

/** Groups is the home screen — PRODUCT §3. */
export default function Index() {
  return <Redirect href="/(tabs)/groups" />;
}
