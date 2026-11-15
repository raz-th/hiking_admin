// actions that more than one admin page needs

export async function banUser(db, userId) {
    const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: '876000h' });
    if (error) throw error;
    await db.from('push_tokens').delete().eq('user_id', userId);
    await db.from('profiles').update({ banned: true }).eq('id', userId);
}

export async function deletePostWithImages(db, postId) {
    const { data: post } = await db.from('posts').select('images').eq('id', postId).maybeSingle();
    const { error } = await db.from('posts').delete().eq('id', postId);
    if (error) throw error;
    const paths = (post?.images || [])
        .map((u) => u.split('/post_images/')[1]?.split('?')[0])
        .filter(Boolean);
    if (paths.length) await db.storage.from('post_images').remove(paths);
}