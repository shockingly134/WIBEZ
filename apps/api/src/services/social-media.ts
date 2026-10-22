import { sql } from "../db";
import { badRequest } from "../http";
/** An expired story cannot be republished by copying someone else's upload URL. */
export async function requireOwnedUploads(ownerId: string, urls: string[]) {
  for (const url of urls) {
    const match = new URL(url).pathname.match(
      /^\/social\/images\/([0-9a-f-]{36})$/i,
    );
    if (!match) continue;
    const [image] =
      await sql`SELECT id FROM social_images WHERE id=${match[1]}::uuid AND owner_id=${ownerId}`;
    if (!image)
      throw badRequest(
        "photo_not_owned",
        "Choose a photo you uploaded yourself",
      );
  }
}
