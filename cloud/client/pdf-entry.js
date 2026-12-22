// The PDF is made in the browser of the player or the admin (no server needed). Loaded as /shared/pdf.js on the cloud site.
import { Buffer } from 'buffer';
import { registerStdFonts } from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import { buildPdf, fileName } from '../../server/report/pdf';
import { answerKey } from '../../server/report/answerkey';
import { setFontSource, FONT_FILES } from '../../server/report/text';

globalThis.Buffer = globalThis.Buffer || Buffer;
registerStdFonts(Helvetica, HelveticaBold);

let fontsReady = null;
const fetchBytes = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

// base: where the site lives, e.g. "/quiz-app"
async function make(report, { base = '', brand = {} } = {}) {
  if (!fontsReady) {
    fontsReady = (async () => {
      const data = {};
      await Promise.all(Object.entries(FONT_FILES).map(async ([k, f]) => (data[k] = Buffer.from(await fetchBytes(`${base}/fonts/${f}`)))));
      setFontSource({ data });
    })().catch((e) => { fontsReady = null; throw e; });
  }
  await fontsReady;
  let logoBytes = null;
  if (brand.logo) logoBytes = await fetchBytes(brand.logo).then((b) => Buffer.from(b)).catch(() => null);
  const buf = await buildPdf(report, { ...brand, logoBytes });
  return { blob: new Blob([buf], { type: 'application/pdf' }), fileName: fileName(report) };
}

globalThis.QuizPdf = { make, answerKey };
