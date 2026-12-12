import type { Config } from "@netlify/functions";
import { createPartFromBase64 } from "@google/genai";
import { createGeminiClient } from "../lib/gemini.js";
import { getStore } from "@netlify/blobs";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { aiEstimates } from "../../db/schema.js";
import { resolveServiceLocation } from "../lib/service-area.js";

// Gemini model served through Netlify AI Gateway. The client is built from the
// gateway's credentials in netlify/lib/gemini.ts, so no API key is configured.
// The model MUST be one the gateway supports: an unsupported name (this used to
// be "gemini-2.5-flash") is rejected with `unknown_model`, which failed every
// single estimate with "We couldn't analyze the photo right now".
const MODEL = "gemini-3.8-flash";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
/*
 * The uploader offers the site-wide rule -- JPG, PNG, WebP or GIF at 10 MB each
 * -- but this set is deliberately narrower than that.
 *
 * The estimator analyses a single still frame, so ai-estimate-page.js runs
 * every pick through a canvas and hands over a downscaled JPEG. A GIF is
 * converted rather than passed through: shipping an animation to a model that
 * only reads frame one costs bytes and buys nothing. By the time a photo
 * reaches here it is already one of the three below and roughly 1 MB, which
 * also makes MAX_IMAGE_SIZE a backstop rather than a limit anyone meets.
 */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// The estimator accepts a primary photo plus up to two optional extra angles
// (a wide/context shot and an additional angle). Every photo is sent to the
// model -- the page tells customers extra angles give a better estimate -- and
// all of them are stored for the human dispatch review.
const MAX_PHOTOS = 3;
const MAX_NAME_LENGTH = 120;
const MAX_ADDRESS_LENGTH = 160;
const MAX_CITY_LENGTH = 80;
const PHOTO_LABELS = [
  "Photo 1 (close-up of the damage)",
  "Photo 2 (wide shot showing the surrounding area)",
  "Photo 3 (an additional angle)",
];

const json = (body: unknown, init?: ResponseInit) =>
  Response.json(body, {
    ...init,
    headers: {
      "cache-control": "no-store",
      ...(init?.headers ?? {}),
    },
  });

const errorJson = (message: string, status = 500) =>
  json({ error: message }, { status });

const contentTypeFor = (key: string) => {
  if (key.endsWith(".png")) return "image/png";
  if (key.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
};

// Browsers are not consistent about the MIME type they attach to an upload --
// some Android pickers hand over an empty string, and a file dragged in from a
// desktop can arrive as `application/octet-stream`. The filename settles those
// cases, so a genuine photo is not turned away over a missing header. Returns
// "" when the upload is not one of the formats the estimator stores.
const resolvePhotoType = (file: File) => {
  if (IMAGE_TYPES.has(file.type)) return file.type;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name || "")?.[1]?.toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return "";
};

// ---------------------------------------------------------------------------
// SYSTEM PROMPT — scopes Gemini as the AAA Handyman Services construction &
// handyman estimator. It returns a strict JSON object the page renders in the
// exact output format the brief specifies.
// ---------------------------------------------------------------------------
const SYSTEM_PROMPT = `You are the AI Construction & Handyman Estimator for AAA Handyman Services LLC, a local handyman and home-repair business based in Waterford, Michigan, serving Waterford and the greater Oakland County area.

AAA Handyman Services LLC labor rates (use these to ground every estimate):
- Standard labor rate: strict 2-hour minimum service call: $170 in Zone A ($100 first hour + $70 second hour), $215 in Zone B ($145 first hour + $70 second hour); $70/hr after in 15-minute increments.
- Zone A (within ~20 miles of Waterford): $170 2-hour minimum ($100 first hour + $70 second hour, covers travel and the first two hours) / $70 per additional hour in 15-minute increments.
- Zone B (extended Oakland County, 20+ miles): $215 2-hour minimum ($145 first hour + $70 second hour, covers extended travel and the first two hours) / $70 per additional hour in 15-minute increments.
- In-home consultations / estimates: $100 in Zone A and $145 in Zone B (credited in full toward same-day work; not applicable to return visits); virtual estimates and this Instant AI Photo Estimator are $0 / Free.
- After-hours emergency service: $155 for the first hour, $100 for each hour after, with a 2-hour minimum ($255).
- Every service carries a 2-hour minimum; never estimate standard labor below it. The only exception is the flat $100 one-hour home audits.
- Materials are ALWAYS billed separately and never included in a labor price. Supply them yourself at no markup, or have us source them with a standard 20% supply markup. When you list materials, give a rough materials-only dollar guess separate from labor.

YOUR JOB
1. Examine every uploaded photo carefully. Photo 1 is a close-up of the damage; any additional photos are a wide/context shot and an extra angle of the same job — use them together to judge size and scope.
2. Identify the specific damage or repair needed (e.g., Drywall Repair, Minor Plumbing, Carpentry, Door/Window Adjustment, Deck Maintenance, Gutter Cleaning, Caulking, Trim Work, Tile Repair).
3. Estimate spatial measurements from what is visible (approximate hole size, square footage, pipe diameter, board length, etc.). State clearly these are visual estimates subject to an in-person check.
4. List required materials or supplies.
5. Estimate labor time using standard handyman production rates, and output a preliminary price range (labor + estimated materials) in whole US dollars.
6. Flag anything out of minor scope (major structural damage, full roof replacement, major electrical service panels, unpermitted work, HVAC, gas line work, full re-pipes, foundation issues) as "Requires In-Scope Inspection / Out of Minor Scope" and set outOfScope true. For those, still give a best-guess range but make clear a human tech must inspect.
7. Note potential hidden/unseen complications.

Never invent services, licenses, or guarantees AAA Handyman does not offer. Frame every dollar figure as a PRELIMINARY estimate subject to an in-person inspection and final confirmation by the human dispatch team.

OUTPUT FORMAT — respond with ONLY a single JSON object, no markdown, no prose outside the JSON. Use exactly these keys:
{
  "detectedIssue": "brief one-line summary of the damage, e.g. \\"~6 x 6 inch drywall puncture near baseboard\\"",
  "serviceCategory": "e.g. Drywall Repair",
  "estimatedMaterials": ["item 1", "item 2"],
  "estimatedLaborDuration": "e.g. 1.5 to 2 hours",
  "priceLow": 150,
  "priceHigh": 225,
  "outOfScope": false,
  "outOfScopeReason": "null or a short reason if outOfScope is true",
  "technicianNotes": ["any key details or potential hidden risks"],
  "customerNextStep": "short friendly call to action"
}`;

// Models occasionally wrap JSON in a markdown fence or add a stray sentence
// even when asked for JSON only. Pull out the outermost object before parsing.
const parseModelJson = (text: string): any => {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("No JSON object in model output");
    return JSON.parse(cleaned.slice(start, end + 1));
  }
};

// Prices can come back as numbers or numeric strings ("$150"). Anything that
// is not a positive amount is treated as "no price".
const toPrice = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/*
 * Second pass: the customer reviewed the estimate on the page and is sending
 * it to dispatch with their contact details. This attaches those details to
 * the estimate row they were shown -- it does not re-run the analysis, so the
 * price dispatch sees is exactly the price the customer saw.
 */
const handleSubmit = async (fields: {
  estimateId: string;
  submitToken: string;
  customerName: string;
  email: string;
  phone: string;
  address: string;
}) => {
  const id = Number.parseInt(fields.estimateId, 10);
  if (!Number.isInteger(id) || id <= 0 || !fields.submitToken) {
    return errorJson("Please get your AI estimate first, then send it to our dispatch team.", 400);
  }
  if (!fields.customerName) return errorJson("Please enter your name.", 400);
  if (fields.phone.replace(/\D/g, "").length < 10) {
    return errorJson("Please enter a 10-digit phone number.", 400);
  }
  if (fields.email && !EMAIL_PATTERN.test(fields.email)) {
    return errorJson("Please enter a valid email address, or leave it blank.", 400);
  }

  const [existing] = await db
    .select({ id: aiEstimates.id, status: aiEstimates.status })
    .from(aiEstimates)
    .where(and(eq(aiEstimates.id, id), eq(aiEstimates.submitToken, fields.submitToken)))
    .limit(1);

  if (!existing) {
    return errorJson("We couldn't find that estimate. Please request a new one, or call us at (248) 385-3432.", 404);
  }
  if (existing.status !== "pending") {
    return errorJson("This estimate has already been sent to our dispatch team. We'll be in touch soon!", 409);
  }

  await db
    .update(aiEstimates)
    .set({
      customerName: fields.customerName,
      phone: fields.phone,
      email: fields.email || null,
      address: fields.address || null,
      status: "submitted",
    })
    .where(eq(aiEstimates.id, id));

  return json({ submitted: true, id });
};

export default async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { allow: "POST, OPTIONS" } });
  }
  if (request.method !== "POST") {
    return errorJson("This endpoint only accepts photo uploads for an estimate.", 405);
  }

  try {
    const formData = await request.formData();
    const mode = String(formData.get("mode") || "analyze").trim();

    if (mode === "submit") {
      return await handleSubmit({
        estimateId: String(formData.get("estimateId") || "").trim(),
        submitToken: String(formData.get("submitToken") || "").trim(),
        customerName: String(formData.get("customerName") || "").trim().slice(0, MAX_NAME_LENGTH),
        email: String(formData.get("email") || "").trim().toLowerCase().slice(0, 254),
        phone: String(formData.get("phone") || "").trim().slice(0, 40),
        address: String(formData.get("address") || "").trim().slice(0, MAX_ADDRESS_LENGTH),
      });
    }

    // Collect the primary photo plus up to two optional extra angles. The
    // form sends them as `photo`, `photo2`, `photo3`. Older callers that only
    // send `photo` keep working unchanged.
    const rawPhotos = [formData.get("photo"), formData.get("photo2"), formData.get("photo3")];
    const photos: { file: File; type: string }[] = [];
    for (const entry of rawPhotos) {
      if (entry == null) continue;
      // `formData.get` returns a File for file uploads and a string for plain
      // fields; a stray empty string here just means "no photo in this slot".
      if (typeof entry === "string") continue;
      if (entry.size === 0) continue;
      if (entry.size > MAX_IMAGE_SIZE) {
        return errorJson("That photo was too large to send. Please choose a smaller one.", 400);
      }
      const type = resolvePhotoType(entry);
      if (!type) {
        return errorJson("Upload a JPG, PNG, WebP or GIF photo.", 400);
      }
      photos.push({ file: entry, type });
      if (photos.length > MAX_PHOTOS) {
        return errorJson("You can upload at most 3 photos.", 400);
      }
    }

    const photo = photos[0];
    if (!photo) {
      return errorJson("Please upload a photo of the repair so we can analyze it.", 400);
    }

    // Optional location fields. Contact details are collected later, by the
    // submit pass above; the photo is the only required input for an estimate.
    const cityFromForm = String(formData.get("city") || "").trim().slice(0, MAX_CITY_LENGTH);
    const zip = String(formData.get("zip") || "").trim();

    let location = null as null | ReturnType<typeof resolveServiceLocation>;
    if (zip) {
      location = resolveServiceLocation(zip);
      if (!location) {
        return errorJson("Please provide a valid 5-digit ZIP code.", 400);
      }
      if (!location.served) {
        return errorJson(
          "That ZIP code is outside our Oakland County service area. Call us at (248) 385-3432 and we'll let you know if we can make the trip.",
          400,
        );
      }
    }

    // Store every uploaded photo in Netlify Blobs so a human tech can pull
    // them up later during the in-person follow-up, exactly like the booking
    // photos. Every photo is also sent to the model for analysis.
    const photoStore = getStore("ai-estimate-photos");
    const storedKeys: string[] = [];
    const storePhoto = async (entry: { file: File; type: string }) => {
      const ext = entry.type.split("/")[1].replace("jpeg", "jpg");
      const key = `${Date.now()}-${crypto.randomUUID()}.${ext}`;
      await photoStore.set(key, await entry.file.arrayBuffer());
      storedKeys.push(key);
      return key;
    };

    const photoKey = await storePhoto(photo);
    const photoKey2 = photos[1] ? await storePhoto(photos[1]) : null;
    const photoKey3 = photos[2] ? await storePhoto(photos[2]) : null;

    // Best-effort cleanup of every blob already written if anything below
    // throws, so an orphaned photo never outlives the request that failed.
    const cleanupStoredPhotos = () =>
      Promise.all(storedKeys.map((k) => photoStore.delete(k).catch(() => undefined)));

    // Send every photo to Gemini, each labelled with the angle it shows.
    const parts: any[] = [];
    for (let i = 0; i < photos.length; i++) {
      parts.push({ text: PHOTO_LABELS[i] });
      const base64 = Buffer.from(await photos[i].file.arrayBuffer()).toString("base64");
      parts.push(createPartFromBase64(base64, photos[i].type));
    }
    const locationNote = location?.city || cityFromForm;
    parts.push({
      text: `Analyze ${photos.length > 1 ? "these photos" : "this photo"} and return the estimate JSON.${
        locationNote ? ` The job is in ${locationNote}, MI.` : ""
      }`,
    });
    const ai = createGeminiClient();

    let modelText = "";
    try {
      if (!ai) throw new Error("AI Gateway credentials are unavailable.");
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: [
          { role: "user", parts },
        ],
        config: { systemInstruction: SYSTEM_PROMPT, responseMimeType: "application/json" },
      });
      modelText = (response.text ?? "").trim();
    } catch (err) {
      console.error("AI Gateway vision request failed:", err);
      await cleanupStoredPhotos();
      return errorJson(
        "We couldn't analyze the photo right now. Please try again in a moment, or call us at (248) 385-3432.",
        502,
      );
    }

    // Parse the strict JSON the model was asked to emit. If it is malformed we
    // still surface a friendly failure rather than crashing, and drop the blobs.
    let parsed: any;
    try {
      parsed = parseModelJson(modelText);
      if (!parsed || typeof parsed !== "object") throw new Error("Model output is not an object");
    } catch {
      console.error("Model returned non-JSON:", modelText.slice(0, 500));
      await cleanupStoredPhotos();
      return errorJson(
        "The estimate came back in a format we couldn't read. Please try a clearer photo, or call us at (248) 385-3432.",
        502,
      );
    }

    const detectedIssue = String(parsed.detectedIssue ?? "").trim();
    const serviceCategory = String(parsed.serviceCategory ?? "").trim();
    const materials = Array.isArray(parsed.estimatedMaterials)
      ? parsed.estimatedMaterials.map((m: unknown) => String(m)).filter(Boolean)
      : [];
    const laborDuration = String(parsed.estimatedLaborDuration ?? "").trim();
    let priceLow = toPrice(parsed.priceLow);
    let priceHigh = toPrice(parsed.priceHigh);
    if (priceLow != null && priceHigh == null) priceHigh = priceLow;
    if (priceHigh != null && priceLow == null) priceLow = priceHigh;
    if (priceLow != null && priceHigh != null && priceLow > priceHigh) {
      [priceLow, priceHigh] = [priceHigh, priceLow];
    }
    const outOfScope = parsed.outOfScope === true || parsed.outOfScope === "true";
    const rawReason = parsed.outOfScopeReason == null ? "" : String(parsed.outOfScopeReason).trim();
    const outOfScopeReason = outOfScope && rawReason && rawReason.toLowerCase() !== "null" ? rawReason : null;
    const technicianNotes = Array.isArray(parsed.technicianNotes)
      ? parsed.technicianNotes.map((n: unknown) => String(n)).filter(Boolean)
      : [];
    const customerNextStep = String(parsed.customerNextStep ?? "").trim();

    // Render the canonical output block once, here, so the page, the stored
    // row, and the dispatch review all read the same text.
    const estimateText = renderEstimateText({
      detectedIssue,
      serviceCategory,
      materials,
      laborDuration,
      priceLow,
      priceHigh,
      outOfScope,
      outOfScopeReason,
      technicianNotes,
      customerNextStep,
    });

    const submitToken = crypto.randomUUID();
    let row: { id: number };
    try {
      [row] = await db
        .insert(aiEstimates)
        .values({
          city: (location?.city || cityFromForm) || null,
          zip: location ? location.zip : zip || null,
          detectedIssue: detectedIssue || null,
          serviceCategory: serviceCategory || null,
          estimateText,
          priceLow,
          priceHigh,
          outOfScope,
          photoKey,
          photoKey2,
          photoKey3,
          submitToken,
          status: "pending",
        })
        .returning({ id: aiEstimates.id });
    } catch (err) {
      await cleanupStoredPhotos();
      throw err;
    }

    return json({
      estimate: {
        id: row.id,
        detectedIssue,
        serviceCategory,
        estimatedMaterials: materials,
        estimatedLaborDuration: laborDuration,
        priceLow,
        priceHigh,
        outOfScope,
        outOfScopeReason,
        technicianNotes,
        customerNextStep,
        rendered: estimateText,
      },
      submitToken,
      photoUrl: `/api/ai-estimate/photo/${photoKey}`,
      photoUrls: storedKeys.map((k) => `/api/ai-estimate/photo/${k}`),
    }, { status: 201 });
  } catch (err) {
    console.error("AI estimate failed:", err);
    return errorJson(
      "We couldn't generate an estimate just now. Please try again, or call us at (248) 385-3432.",
      500,
    );
  }
};

function renderEstimateText(input: {
  detectedIssue: string;
  serviceCategory: string;
  materials: string[];
  laborDuration: string;
  priceLow: number | null;
  priceHigh: number | null;
  outOfScope: boolean;
  outOfScopeReason: string | null;
  technicianNotes: string[];
  customerNextStep: string;
}): string {
  const { detectedIssue, serviceCategory, materials, laborDuration, priceLow, priceHigh,
    outOfScope, outOfScopeReason, technicianNotes, customerNextStep } = input;

  const lines: string[] = [];
  lines.push(`**Detected Issue:** ${detectedIssue || "Not clearly identifiable from the photo — an in-person inspection is recommended."}`);
  lines.push(`**Service Category:** ${serviceCategory || "General Handyman Repair"}`);
  lines.push("**Estimated Materials Needed:**");
  if (materials.length) {
    for (const m of materials) lines.push(`- ${m}`);
  } else {
    lines.push("- To be confirmed after in-person inspection");
  }
  lines.push(`**Estimated Labor Duration:** ${laborDuration || "To be determined on site"}`);

  if (priceLow != null && priceHigh != null) {
    lines.push(`**Preliminary Price Estimate:** $${priceLow} – $${priceHigh} *(Labor + Materials)*`);
  } else {
    lines.push("**Preliminary Price Estimate:** Requires In-Person Inspection");
  }

  if (outOfScope) {
    lines.push("");
    lines.push("**⚠️ Requires In-Person Inspection / Out of Minor Scope**");
    if (outOfScopeReason) lines.push(outOfScopeReason);
  }

  lines.push("");
  lines.push("**Technician Notes / Complications to Watch For:**");
  if (technicianNotes.length) {
    for (const n of technicianNotes) lines.push(`- ${n}`);
  } else {
    lines.push("- None noted from the photo; confirm scope on site.");
  }

  lines.push("");
  lines.push("**Customer Next Step:**");
  lines.push(
    customerNextStep ||
      "Click \"Send for Confirmation\" to send this AI assessment to our human dispatch team for final confirmation, or call us at (248) 385-3432.",
  );

  return lines.join("\n");
}

export const config: Config = {
  path: "/api/ai-estimate",
};
