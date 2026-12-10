import { AccessError } from './accounts.js';

export function whatsappVerification(env = process.env) {
  const { TWILIO_VERIFY_SERVICE_SID: service, TWILIO_API_KEY: key, TWILIO_API_SECRET: secret } = env;
  async function request(resource, fields) {
    if (!/^VA[0-9a-f]{32}$/i.test(service ?? '') || !key || !secret) {
      throw new AccessError(503, 'WhatsApp যাচাইকরণ এখনো চালু হয়নি।');
    }
    let response;
    try {
      response = await fetch('https://verify.twilio.com/v2/Services/' + service + '/' + resource, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64') },
        body: new URLSearchParams(fields),
      });
    } catch {
      throw new AccessError(503, 'WhatsApp যাচাইকরণে সংযোগ পাওয়া যায়নি।');
    }
    if (resource === 'VerificationCheck' && [400, 404].includes(response.status)) return {};
    if (response.status === 429) throw new AccessError(429, 'কিছুক্ষণ পরে আবার OTP চেষ্টা করুন।');
    if (!response.ok) throw new AccessError(503, 'WhatsApp যাচাইকরণ সম্পন্ন করা যায়নি।');
    return response.json();
  }
  return {
    async send(phone) {
      const result = await request('Verifications', { To: '+88' + phone, Channel: 'whatsapp' });
      if (!/^VE[0-9a-f]{32}$/i.test(result.sid ?? '') || result.channel !== 'whatsapp' || result.status !== 'pending') {
        throw new AccessError(503, 'WhatsApp OTP পাঠানো যায়নি।');
      }
      return result.sid;
    },
    async check(providerId, code) {
      const result = await request('VerificationCheck', { VerificationSid: providerId, Code: code });
      return result.status === 'approved';
    },
  };
}
