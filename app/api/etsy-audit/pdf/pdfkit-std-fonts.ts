/**
 * Pre-registers pdfkit's standard font metrics.
 *
 * pdfkit 0.20 ships its standard-font metrics as importable modules
 * (`pdfkit/standard-fonts/*`), and its Node build is supposed to register
 * them on its own. Inside a bundled serverless build it does not, so the
 * first render falls back to reading `.afm` files out of pdfkit's package
 * directory — which no longer exists — and throws:
 *
 *   Cannot load the standard font "Helvetica" from pdfkit's package
 *   directory, which is not available once pdfkit is bundled into another
 *   file.
 *
 * `@react-pdf/font`'s browser build solves this by importing every standard
 * font and calling registerStdFonts() up front. Its Node build forgets to.
 * We do it ourselves. This module must be imported before @react-pdf/renderer
 * so the metrics are in place before any document is created.
 */

import { registerStdFonts } from "pdfkit";
import Courier from "pdfkit/standard-fonts/Courier";
import CourierBold from "pdfkit/standard-fonts/CourierBold";
import CourierBoldOblique from "pdfkit/standard-fonts/CourierBoldOblique";
import CourierOblique from "pdfkit/standard-fonts/CourierOblique";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";
import HelveticaBoldOblique from "pdfkit/standard-fonts/HelveticaBoldOblique";
import HelveticaOblique from "pdfkit/standard-fonts/HelveticaOblique";
import SymbolFont from "pdfkit/standard-fonts/Symbol";
import TimesBold from "pdfkit/standard-fonts/TimesBold";
import TimesBoldItalic from "pdfkit/standard-fonts/TimesBoldItalic";
import TimesItalic from "pdfkit/standard-fonts/TimesItalic";
import TimesRoman from "pdfkit/standard-fonts/TimesRoman";
import ZapfDingbats from "pdfkit/standard-fonts/ZapfDingbats";

registerStdFonts(
  Courier,
  CourierBold,
  CourierBoldOblique,
  CourierOblique,
  Helvetica,
  HelveticaBold,
  HelveticaBoldOblique,
  HelveticaOblique,
  SymbolFont,
  TimesBold,
  TimesBoldItalic,
  TimesItalic,
  TimesRoman,
  ZapfDingbats
);
