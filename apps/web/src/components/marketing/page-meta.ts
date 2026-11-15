import type { Metadata } from "next";

interface PageMetaInput {
  title: string;
  description: string;
  path: string;
  /** Draft pages are kept out of search results. */
  noindex?: boolean;
}

export function pageMeta({ title, description, path, noindex = false }: PageMetaInput): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      type: "website",
      locale: "en_SG",
      siteName: "WIBEZ",
      url: path,
    },
    ...(noindex ? { robots: { index: false } } : {}),
  };
}
