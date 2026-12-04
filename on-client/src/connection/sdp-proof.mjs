// 공개 프로토콜: JSON 배열로 필드 경계를 고정한다. 개인키·토큰을 다루지 않는다.
export const enrollmentMessage=(code,publicKeyHash)=>Buffer.from(JSON.stringify(['keshev.sdp.enroll.v1',code,publicKeyHash]),'utf8');
export const sessionMessage=(deviceId,challenge)=>Buffer.from(JSON.stringify(['keshev.sdp.session.v1',deviceId,challenge]),'utf8');
