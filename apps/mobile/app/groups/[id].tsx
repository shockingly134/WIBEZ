import { View, Text, StyleSheet } from "react-native";
import { useLocalSearchParams } from "expo-router";

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Group</Text>
      <Text style={styles.subtitle}>{id}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  title:     { fontSize: 28, fontWeight: "700", color: "#fff", marginBottom: 8 },
  subtitle:  { fontSize: 15, color: "#6C757D" },
});
