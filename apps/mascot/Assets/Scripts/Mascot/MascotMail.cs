using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Networking;

public sealed partial class MascotApp
{
    MascotFileDrop fileDrop;
    bool mailOpen, mailBusy, mailSaving;
    string mailFilename, mailText, mailNotice, mailRequestId;
    byte[] mailBytes;
    JArray mailTasks;
    JObject selectedMail, mailReview;
    Vector2 mailScroll, dropFrom;
    float paperAt = -100f;
    Rect mailRect;
    string MailApi {
        get {
            var uri=new UriBuilder(config.server);
            uri.Scheme=uri.Scheme=="wss"?"https":"http";
            uri.Path="/mail-work/"; uri.Query=""; uri.Fragment="";
            return uri.Uri.ToString();
        }
    }
    void TakeDroppedMail()
    {
        while(fileDrop!=null && fileDrop.Pending.TryDequeue(out var drop)){
            var pos=new Vector3(drop.X*Screen.width,(1-drop.Y)*Screen.height,10);
            if(!bodies["noi"].HitTest(cam.ScreenToWorldPoint(pos)))continue;
            if(mailOpen){Say("noi","먼저 받은 파일부터 확인해 주세요.");continue;}
            if(string.IsNullOrEmpty(drop.Path)){Say("noi","파일은 한 번에 하나씩 건네주세요.");continue;}
            var ext=Path.GetExtension(drop.Path).ToLowerInvariant();
            if(ext!=".txt" && ext!=".pdf"){Say("noi","PDF나 메모장 TXT 파일을 건네주세요.");continue;}
            try {
                using var input=new FileStream(drop.Path,FileMode.Open,FileAccess.Read,FileShare.Read);
                if(input.Length<1 || input.Length>5*1024*1024){Say("noi","1바이트부터 5MB까지 받을 수 있어요.");continue;}
                using var reader=new BinaryReader(input);
                mailBytes=reader.ReadBytes((int)input.Length);
            } catch(IOException){Say("noi","파일을 읽을 수 없어요. 저장한 뒤 다시 건네주세요.");continue;}
              catch(UnauthorizedAccessException){Say("noi","이 파일을 열 권한이 없어요.");continue;}
            mailFilename=Path.GetFileName(drop.Path);
            mailText="안녕하세요. 요청하신 파일을 첨부합니다.\n확인 부탁드립니다.";
            mailTasks=null;selectedMail=null;mailReview=null;mailScroll=Vector2.zero;
            mailRequestId=Guid.NewGuid().ToString();
            dropFrom=new Vector2(pos.x,Screen.height-pos.y);paperAt=Time.unscaledTime;
            var origin=cam.WorldToScreenPoint(bodies["noi"].Feet);
            var w=Mathf.Min(430,Screen.width-12);var h=Mathf.Min(335,Screen.height-12);
            mailRect=new Rect(Mathf.Clamp(origin.x-w*.5f,6,Screen.width-w-6),Mathf.Clamp(Screen.height-origin.y-h-165,6,Screen.height-h-6),w,h);
            mailOpen=true; menuOpen=false;
            if(chatOpen) CloseChat();
            TransparentWindow.Focus();
            Say("noi","받았어요! 언니, 어느 메일에 붙일까?");
            StartCoroutine(MailCall("tasks"));
        }
    }
    void MailPoses()
    {
        if(!mailOpen)return;
        if(Time.unscaledTime-paperAt<.8f)bodies["noi"].WorkPose="read_note";
        bodies["sian"].WorkPose=mailSaving?"type":"read_note";
    }
    IEnumerator MailCall(string action)
    {
        mailBusy=true;mailSaving=action=="draft";
        mailNotice=action=="tasks"?"메일 할 일을 확인하는 중…":action=="draft"?"Gmail 초안 저장 중…":"Gmail 발송 중…";
        UnityWebRequest req;
        if(action=="draft"){
            var form=new List<IMultipartFormSection>{
                new MultipartFormDataSection("taskId",(string)selectedMail["id"]),
                new MultipartFormDataSection("requestId",mailRequestId),
                new MultipartFormDataSection("filename",mailFilename),
                new MultipartFormDataSection("body",mailText),
                new MultipartFormFileSection("file",mailBytes,"attachment","application/octet-stream")
            };
            req=UnityWebRequest.Post(MailApi+"draft",form);
        } else if(action=="send"){
            req=new UnityWebRequest(MailApi+"draft/"+(string)mailReview["token"]+"/send","POST");
            req.downloadHandler=new DownloadHandlerBuffer();
        } else req=UnityWebRequest.Get(MailApi+"tasks");
        using(req){
            req.timeout=40;req.redirectLimit=0;
            req.SetRequestHeader("X-MyAgent-Mail","review");
            yield return req.SendWebRequest();
            mailBusy=mailSaving=false;
            try {
                var data=JObject.Parse(req.downloadHandler.text);
                if(req.result!=UnityWebRequest.Result.Success)throw new Exception((string)data["message"] ?? req.error);
                mailNotice=null;
                if(action=="tasks"){
                    mailTasks=(JArray)data["tasks"];
                    if(mailTasks.Count==1) selectedMail=(JObject)mailTasks[0];
                    if(mailTasks.Count>0) Say("sian",mailTasks.Count==1 ? "이 메일에 붙일까? 파일 이름 한 번 봐줘." : "어느 메일에 답할지 골라 줘.",4f);
                    if(mailTasks.Count==0)mailNotice="채팅에서 먼저 ‘이 메일의 할 일을 챙겨줘’라고 해 주세요.";
                } else if(action=="draft"){
                    mailReview=data;mailScroll=Vector2.zero;mailBytes=null;
                    Say("sian","초안 저장했어. 받는 사람과 첨부 파일을 확인해 줘.");
                } else {CloseMail();Say("sian","보냈어. 같은 메일 대화에서 확인할 수 있어.");}
            } catch(Exception e){
                mailNotice=req.responseCode==0?"서버 연결을 확인해 주세요.":e.Message;
                if(action=="send")mailNotice+=" Gmail 보낸편지함과 임시보관함을 확인해 주세요.";
            }
        }
    }
    void CloseMail(){mailOpen=false;mailBytes=null;selectedMail=null;mailReview=null;mailTasks=null;}
    void DrawMail()
    {
        if(!mailOpen)return;
        float progress=(Time.unscaledTime-paperAt)/.8f;
        if(progress>=0 && progress<1){
            var hand=cam.WorldToScreenPoint(bodies["noi"].Feet+Vector2.up*(bodies["noi"].Look.Height*.48f));
            var end=new Vector2(hand.x,Screen.height-hand.y);
            var p=Vector2.Lerp(dropFrom,end,Mathf.SmoothStep(0,1,progress));
            p.y-=18*Mathf.Sin(progress*Mathf.PI);
            GUI.Box(new Rect(p.x-21,p.y-12,42,24),Path.GetExtension(mailFilename).Substring(1).ToUpperInvariant());
        }
        GUILayout.BeginArea(mailRect,GUI.skin.window);
        GUILayout.Label(mailReview==null?"시안 · 첨부할 답장 확인":"시안 · 발송 전 최종 확인");
        mailScroll=GUILayout.BeginScrollView(mailScroll);
        GUILayout.Label("첨부 파일   "+mailFilename);
        if(mailReview!=null){
            GUILayout.Label("받는 사람   "+(string)mailReview["to"]);
            GUILayout.Label("제목   "+(string)mailReview["subject"]);
            GUILayout.Label((string)mailReview["body"],GUI.skin.textArea);
        } else if(selectedMail!=null){
            GUILayout.Label("원본 메일   "+(string)selectedMail["subject"]);
            GUILayout.Label("회신 대상   "+(string)selectedMail["recipient"]);
            GUI.enabled=!mailBusy;
            var next=GUILayout.TextArea(mailText,12000,GUILayout.MinHeight(62));
            if(next!=mailText){mailText=next;mailRequestId=Guid.NewGuid().ToString();}
            if(mailTasks.Count>1 && GUILayout.Button("다른 메일 선택")){selectedMail=null;mailRequestId=Guid.NewGuid().ToString();}
            GUI.enabled=true;
        } else if(mailTasks!=null){
            foreach(JObject task in mailTasks)
                if(GUILayout.Button((string)task["title"]+"\n"+(string)task["subject"]+" · "+(string)task["recipient"])){
                    selectedMail=task;mailRequestId=Guid.NewGuid().ToString();mailScroll=Vector2.zero;
                }
        }
        if(!string.IsNullOrEmpty(mailNotice))GUILayout.Label(mailNotice);
        GUILayout.EndScrollView();GUILayout.BeginHorizontal();GUI.enabled=!mailBusy;
        if(GUILayout.Button(mailReview==null?"취소":"초안으로 남기기"))CloseMail();
        if(mailOpen && mailReview!=null){
            if(GUILayout.Button("확인하고 발송"))StartCoroutine(MailCall("send"));
        } else if(mailOpen && selectedMail!=null && !string.IsNullOrWhiteSpace(mailText)){
            if(GUILayout.Button("이 메일에 첨부 초안 저장"))StartCoroutine(MailCall("draft"));
        } else if(mailOpen && GUILayout.Button("할 일 새로고침"))StartCoroutine(MailCall("tasks"));
        GUI.enabled=true;GUILayout.EndHorizontal();GUILayout.EndArea();
    }
}
