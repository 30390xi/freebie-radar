package top.zichuanlan.radar

/** 分享文案：url 为空返回 null；title 为空就只发 url。 */
data class SharePayload(val text: String, val title: String)

fun sharePayload(title: String, url: String): SharePayload? {
    val cleanTitle = title.trim()
    val cleanUrl = url.trim()
    if (cleanUrl.isEmpty()) return null
    val text = if (cleanTitle.isEmpty()) cleanUrl else "$cleanTitle\n$cleanUrl"
    return SharePayload(text, cleanTitle)
}
