// The phone's own address lookup, in one place so the phone run can put a stand-in there. A simulated
// phone asks the internet for it, and the answers would change from day to day.
import { geocodeAsync, reverseGeocodeAsync } from "expo-location";
import { createContext } from "react";

export const phoneLookup = { geocodeAsync, reverseGeocodeAsync };

export type AddressLookup = typeof phoneLookup;

export const AddressLookupContext = createContext<AddressLookup>(phoneLookup);
