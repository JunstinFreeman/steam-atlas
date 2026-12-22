// M3 公共编码，供其他视图复用。
export const GENRES = ['Action', 'Adventure', 'RPG', 'Strategy', 'Simulation', 'Casual', 'Sports', 'Racing', 'Massively Multiplayer', 'Free To Play', 'Early Access'];
export const COLORS = ['#4e79a7', '#f28e2b', '#b07aa1', '#59a14f', '#76b7b2', '#e15759', '#edc948', '#9c755f', '#af5b8f', '#248b8f', '#6b7280'];
export const genreColor = genre => COLORS[GENRES.indexOf(genre)] || '#64748b';
export const numberText = value => value == null ? '暂无数据' : Number(value).toLocaleString('zh-CN');
export const nodeRadius = node => Math.min(11, 2.5 + Math.sqrt(Math.max(0, node.num_reviews || 0)) * .018);

// 平均连接聚合：层次由共现相似度推导，仅用于组织边绑定路径。
export function buildGenreHierarchy(genres, matrix) {
  let clusters = genres.map((name, i) => ({ name, members: [i] })), serial = 0;
  const similarity = (a, b) => {
    let sum = 0;
    for (const i of a.members) for (const j of b.members) {
      const denominator = Math.sqrt(matrix[i][i] * matrix[j][j]);
      sum += denominator ? matrix[i][j] / denominator : 0;
    }
    return sum / (a.members.length * b.members.length);
  };
  while (clusters.length > 1) {
    let best = -Infinity, ai = 0, bi = 1;
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
      const score = similarity(clusters[i], clusters[j]);
      if (score > best) { best = score; ai = i; bi = j; }
    }
    const a = clusters[ai], b = clusters[bi];
    const merged = { name: `group-${serial++}`, members: [...a.members, ...b.members], children: [a, b] };
    clusters = clusters.filter((_, i) => i !== ai && i !== bi); clusters.push(merged);
  }
  return clusters[0];
}
