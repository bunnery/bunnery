/** The security app's entry: the kit's styles, this app's, and the boot. */
import { boot } from "./boot";
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "../kit/components/components.css";
import "./security.css";
// The idle guard's screens: a page entry's, never the kit's, so the idle
// embed's source pulls in no stylesheet of its own.
import "../kit/idle/idle.css";

boot();
