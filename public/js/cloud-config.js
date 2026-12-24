'use strict';
/*
 * 《学习题库》云服务公共配置（公开信息，会随页面一起下发；不含任何密钥）
 * 来源：WorkBuddy 云服务 activate 返回的 publicConfig（应用：学习题库 / wbapp_Cpkz1nqUootPDNheCz1H1X）
 * 说明：
 *   1) publishableKey 只用来标识"是哪个应用"，本身不带任何权限；服务端会校验请求来自已发布域名。
 *   2) 因此云功能（云账号登录、云端备份、AI 解析）只在已发布网址上可用；
 *      在本机 http://localhost:8788 打开时云功能会被拒绝，这是平台限制，属正常现象，不影响本机做题。
 *   3) 以后重新发布（同一应用）时地址不变，这里无需改动。
 */
window.WBCLOUD_CONFIG = {
  endpoint: 'https://nursing-quiz-bank-94356.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_Cpkz1nqUootPDNheCz1H1X_4hDEaz6cwSChaWMzJtV3HIXsZSFV5bcj',
};
