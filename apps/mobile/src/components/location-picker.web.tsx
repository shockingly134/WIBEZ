import { createElement, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTheme } from "./theme";

// Google owns these browser objects; keep their dynamic SDK surface at this boundary.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MapsSdk = any;
let loading: Promise<MapsSdk> | undefined;
function loadMaps(key: string): Promise<MapsSdk> {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places&v=weekly&loading=async&callback=wibezMapsReady`;
    const target = window as unknown as { google: { maps: MapsSdk }; wibezMapsReady?: () => void };
    target.wibezMapsReady = () => { resolve(target.google.maps); delete target.wibezMapsReady; };
    script.onerror = () => { loading = undefined; script.remove(); reject(new Error("Maps could not load")); };
    document.head.appendChild(script);
  });
  return loading;
}
export function LocationPicker({ address, onAddress }: { address: string; onAddress: (v: string) => void }) {
  const { t } = useTheme();
  const mount = useRef<HTMLDivElement>(null), latest = useRef(onAddress); latest.current = onAddress;
  const [error, setError] = useState("");
  const key = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  useEffect(() => {
    if (!key || !mount.current) return;
    let live = true;
    const authTarget = window as unknown as { gm_authFailure?: () => void };
    const oldAuthFailure = authTarget.gm_authFailure;
    authTarget.gm_authFailure = () => { if (live) setError("Google Maps is unavailable right now. Choose your district and enter a nearby MRT or address below."); };
    let cleanup = () => {};
    void loadMaps(key).then(maps => {
      if (!live || !mount.current) return;
      const searchContainer = document.createElement("div"), mapContainer = document.createElement("div");
      mapContainer.style.cssText = "height:280px;border-radius:16px;overflow:hidden;margin-top:12px";
      mount.current.replaceChildren(searchContainer, mapContainer);
      const map = new maps.Map(mapContainer, { center: { lat: 1.3521, lng: 103.8198 }, zoom: 11, disableDefaultUI: true, zoomControl: true, gestureHandling: "cooperative", restriction: { latLngBounds: { north: 1.48, south: 1.2, west: 103.59, east: 104.1 }, strictBounds: true } });
      const search = new maps.places.PlaceAutocompleteElement({ includedRegionCodes: ["sg"], placeholder: "Search a neighbourhood, MRT or address" });
      search.setAttribute("aria-label", "Search Singapore locations"); search.style.width = "100%"; searchContainer.appendChild(search);
      const marker = new maps.Marker({ map });
      const geocoder = new maps.Geocoder();
      let request = 0;
      const clicked = map.addListener("click", async (event: { latLng: unknown }) => {
        if (!event.latLng) return;
        const id = ++request;
        marker.setPosition(event.latLng);
        try { const result = await geocoder.geocode({ location: event.latLng, region: "sg" }); if (live && id === request && result.results[0]) latest.current(result.results[0].formatted_address); }
        catch { if (live) setError("Couldn’t identify that spot. Search above or enter your address below."); }
      });
      const selected = async (event: { placePrediction: { toPlace: () => MapsSdk } }) => {
        const id = ++request;
        try { const place = event.placePrediction.toPlace(); await place.fetchFields({ fields: ["displayName", "formattedAddress", "location"] }); if (!live || id !== request) return;
          latest.current(place.formattedAddress || place.displayName); marker.setPosition(place.location); map.panTo(place.location); map.setZoom(15); setError("");
        } catch { if (live) setError("Couldn’t load that location. Try another search."); }
      };
      search.addEventListener("gmp-select", selected);
      search.addEventListener("gmp-error", () => setError("Maps search is unavailable. You can still choose your district below."));
      cleanup = () => { clicked.remove(); maps.event.clearInstanceListeners(map); marker.setMap(null); search.removeEventListener("gmp-select", selected); };
    }).catch(() => { if (live) setError("Maps couldn’t load. Choose your district or enter an address below."); });
    return () => { live = false; cleanup(); mount.current?.replaceChildren(); authTarget.gm_authFailure = oldAuthFailure; };
  }, [key]);
  if (!key) return <View style={{ gap: 4 }}><Text style={{ color: t.text, fontWeight: "600" }}>Start with your side of Singapore</Text><Text style={{ color: t.muted, lineHeight: 20 }}>Choose a district below, or enter a nearby MRT or address.</Text></View>;
  return <View style={{ gap: 10 }}>
    {createElement("div", { ref: mount, style: { minHeight: error ? 0 : 56, display: error ? "none" : undefined, colorScheme: "light" } })}
    {!!error && <Text accessibilityRole="alert" style={{ color: t.red }}>{error}</Text>}
    {!!address && <Text style={{ color: t.violet, fontWeight: "600", lineHeight: 22 }}>{address}</Text>}
    <Text style={{ color: t.muted, fontSize: 12, lineHeight: 18 }}>Search is powered by Google Maps. Searches and map taps are sent to Google; your selected address is saved only on this device.</Text>
  </View>;
}
