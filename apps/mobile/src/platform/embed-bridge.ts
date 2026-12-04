export type EmbedBridgeEvent =
  | { type: "ready"; duration?: number }
  | { type: "state"; playing: boolean }
  | { type: "progress"; currentTime: number; duration?: number }
  | { type: "ended"; duration?: number }
  | { type: "error"; code?: number };

export function parseEmbedBridgeMessage(raw: string): EmbedBridgeEvent | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    switch (parsed.type) {
      case "ready":
        return {
          type: "ready",
          duration:
            typeof parsed.duration === "number" && parsed.duration > 0
              ? parsed.duration
              : undefined,
        };
      case "state":
        return { type: "state", playing: Boolean(parsed.playing) };
      case "progress":
        return {
          type: "progress",
          currentTime:
            typeof parsed.currentTime === "number" && parsed.currentTime >= 0
              ? parsed.currentTime
              : 0,
          duration:
            typeof parsed.duration === "number" && parsed.duration > 0
              ? parsed.duration
              : undefined,
        };
      case "ended":
        return {
          type: "ended",
          duration:
            typeof parsed.duration === "number" && parsed.duration > 0
              ? parsed.duration
              : undefined,
        };
      case "error":
        return {
          type: "error",
          code: typeof parsed.code === "number" ? parsed.code : undefined,
        };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function buildYouTubeBridgeHtml(
  videoId: string,
  autoplay: boolean
): string {
  const safeId = JSON.stringify(videoId);
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <style>
    html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}
  </style>
</head>
<body>
  <div id="player"></div>
  <script>
    function post(payload){try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify(payload));}catch(e){}}
    var player=null,timer=null;
    function startPoll(){
      if(timer) return;
      timer=setInterval(function(){
        if(!player||typeof player.getCurrentTime!=="function") return;
        post({type:"progress",currentTime:player.getCurrentTime()||0,duration:player.getDuration()||0});
      },1000);
    }
    function stopPoll(){if(timer){clearInterval(timer);timer=null;}}
    function onYouTubeIframeAPIReady(){
      player=new YT.Player("player",{
        width:"100%",
        height:"100%",
        videoId:${safeId},
        playerVars:{playsinline:1,rel:0,modestbranding:1,enablejsapi:1,autoplay:${autoplay ? 1 : 0}},
        events:{
          onReady:function(){
            post({type:"ready",duration:player.getDuration?player.getDuration():0});
            if(${autoplay ? "true" : "false"}){try{player.playVideo();}catch(e){}}
          },
          onStateChange:function(ev){
            if(ev.data===YT.PlayerState.PLAYING){
              post({type:"state",playing:true});
              startPoll();
            }else if(ev.data===YT.PlayerState.PAUSED){
              post({type:"state",playing:false});
              stopPoll();
            }else if(ev.data===YT.PlayerState.ENDED){
              stopPoll();
              post({type:"ended",duration:player.getDuration?player.getDuration():0});
            }
          },
          onError:function(ev){
            stopPoll();
            post({type:"error",code:ev&&typeof ev.data==="number"?ev.data:undefined});
          }
        }
      });
    }
    var tag=document.createElement("script");
    tag.src="https://www.youtube.com/iframe_api";
    tag.onerror=function(){post({type:"error"});};
    document.head.appendChild(tag);
  </script>
</body>
</html>`;
}

export function buildSoundCloudBridgeHtml(embedUrl: string): string {
  const safeSrc = JSON.stringify(embedUrl);
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <style>
    html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#000;overflow:hidden;}
  </style>
</head>
<body>
  <iframe id="sc" allow="autoplay"></iframe>
  <script>
    function post(payload){try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify(payload));}catch(e){}}
    var iframe=document.getElementById("sc");
    iframe.src=${safeSrc};
    function bindWidget(){
      if(!window.SC||!window.SC.Widget){post({type:"error"});return;}
      var w=window.SC.Widget(iframe);
      var dur=0;
      w.bind(window.SC.Widget.Events.READY,function(){
        w.getDuration(function(ms){dur=(ms||0)/1000;post({type:"ready",duration:dur});});
      });
      w.bind(window.SC.Widget.Events.PLAY,function(){post({type:"state",playing:true});});
      w.bind(window.SC.Widget.Events.PAUSE,function(){post({type:"state",playing:false});});
      w.bind(window.SC.Widget.Events.FINISH,function(){post({type:"ended",duration:dur});});
      w.bind(window.SC.Widget.Events.PLAY_PROGRESS,function(ev){
        var cur=ev&&typeof ev.currentPosition==="number"?ev.currentPosition/1000:0;
        post({type:"progress",currentTime:cur,duration:dur});
      });
      w.bind(window.SC.Widget.Events.ERROR,function(){post({type:"error"});});
    }
    var tag=document.createElement("script");
    tag.src="https://w.soundcloud.com/player/api.js";
    tag.onload=bindWidget;
    tag.onerror=function(){post({type:"error"});};
    document.head.appendChild(tag);
  </script>
</body>
</html>`;
}
