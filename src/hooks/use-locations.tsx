import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { FALLBACK_LOCATIONS } from "@/data/fallback-locations";
import { useAuth } from "./use-auth";

export interface Location {
  id: string;
  af_source_id: string | null;
  af_url: string | null;
  name: string;
  address: string;
  lat: number;
  lng: number;
  country: string;
  region: string | null;
  is_24h: boolean;
  status: string;
  is_active: boolean;
  last_seen_at: string | null;
  source_updated_at: string | null;
}

export interface Visit {
  id: string;
  user_id: string;
  location_id: string;
  visited_at: string;
  notes: string | null;
}

export function useLocations() {
  const { user } = useAuth();
  const [locations, setLocations] = useState<Location[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [loading, setLoading] = useState(true);
  const [locationsError, setLocationsError] = useState<string | null>(null);
  const [usingFallbackLocations, setUsingFallbackLocations] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const { data: locs, error: locsError } = await supabase
      .from("locations")
      .select("*")
      .eq("country", "SG")
      .or("is_active.is.null,is_active.eq.true")
      .order("name");

    if (locs && locs.length > 0) {
      setLocations(locs as Location[]);
      setLocationsError(null);
      setUsingFallbackLocations(false);
    } else {
      // Retry with only the original columns. This still works if the
      // sync metadata columns are missing from the live database.
      const { data: basicLocs, error: basicError } = await supabase
        .from("locations")
        .select("id,name,address,lat,lng,country,region,is_24h")
        .eq("country", "SG")
        .order("name");

      if (basicLocs && basicLocs.length > 0) {
        setLocations(
          basicLocs.map((loc) => ({
            ...loc,
            af_source_id: null,
            af_url: null,
            status: "Open",
            is_active: true,
            last_seen_at: null,
            source_updated_at: null,
          })) as Location[],
        );
        setLocationsError(null);
        setUsingFallbackLocations(false);
      } else {
        // Never show a silent 0 outlets. Use the saved outlet list from
        // the seed migration so visitors can still browse the map while
        // the live database is checked.
        console.error("Could not load live outlets", locsError ?? basicError);
        setLocations(FALLBACK_LOCATIONS);
        setLocationsError(
          "Live outlet data could not load, so a saved outlet list is shown.",
        );
        setUsingFallbackLocations(true);
      }
    }

    if (user) {
      const { data: vis } = await supabase.from("visits").select("*").eq("user_id", user.id);
      if (vis) setVisits(vis as Visit[]);
    } else {
      setVisits([]); // clear when signed out so markers reset
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const toggleVisit = async (locationId: string): Promise<{ requiresAuth: boolean }> => {
    if (!user) return { requiresAuth: true };
    // Saved fallback outlets are for browsing only. Their ids are not
    // database rows, so do not try to save a visit against them.
    if (locationId.startsWith("fallback-")) return { requiresAuth: true };

    const existing = visits.find((v) => v.location_id === locationId);
    if (existing) {
      // Optimistic remove
      setVisits((prev) => prev.filter((v) => v.location_id !== locationId));
      await supabase.from("visits").delete().eq("id", existing.id);
    } else {
      // Optimistic add
      const tempVisit: Visit = {
        id: crypto.randomUUID(),
        user_id: user.id,
        location_id: locationId,
        visited_at: new Date().toISOString(),
        notes: null,
      };
      setVisits((prev) => [...prev, tempVisit]);
      const { data } = await supabase
        .from("visits")
        .insert({ user_id: user.id, location_id: locationId })
        .select()
        .single();
      if (data) {
        setVisits((prev) => prev.map((v) => (v.id === tempVisit.id ? (data as Visit) : v)));
      }
    }
    return { requiresAuth: false };
  };

  const updateVisit = async (
    locationId: string,
    patch: { visited_at?: string; notes?: string | null },
  ) => {
    if (!user) return;
    const existing = visits.find((v) => v.location_id === locationId);
    if (!existing) return;

    const next = { ...existing, ...patch };
    setVisits((prev) => prev.map((v) => (v.location_id === locationId ? next : v)));
    await supabase
      .from("visits")
      .update({
        visited_at: patch.visited_at,
        notes: patch.notes,
      })
      .eq("id", existing.id);
  };

  const isVisited = (locationId: string) => visits.some((v) => v.location_id === locationId);
  const getVisit = (locationId: string) => visits.find((v) => v.location_id === locationId);
  const visitedCount = visits.length;
  const totalCount = locations.length;
  const percentage = totalCount > 0 ? Math.round((visitedCount / totalCount) * 100) : 0;

  return {
    locations,
    visits,
    loading,
    locationsError,
    usingFallbackLocations,
    toggleVisit,
    updateVisit,
    isVisited,
    getVisit,
    visitedCount,
    totalCount,
    percentage,
    isAuthed: !!user,
    refetch: fetchData,
  };
}
