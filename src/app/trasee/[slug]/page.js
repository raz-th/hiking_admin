import { redirect } from 'next/navigation';

// /trasee/1259696-cheia-vf-gropsoarele -> the editor, with that trail open
export default async function TrailRedirect({ params }) {
    const { slug } = await params;
    redirect(`/trasee?id=${encodeURIComponent(decodeURIComponent(slug).split('-')[0])}`);
}