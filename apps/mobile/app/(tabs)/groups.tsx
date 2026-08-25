import { View, Text, StyleSheet } from "react-native";

export default function GroupsScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Groups</Text>
      <Text style={styles.subtitle}>Your group chats and bookings</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  title:     { fontSize: 28, fontWeight: "700", color: "#fff", marginBottom: 8 },
  subtitle:  { fontSize: 15, color: "#6C757D" },
});
