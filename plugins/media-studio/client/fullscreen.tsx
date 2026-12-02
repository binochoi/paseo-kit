// 전체화면에서 영상 위에 얹는 조작 막대.
// 마우스는 움직일 때, 손가락은 화면을 누를 때 나타나고, 재생 중에는 잠시 뒤 사라진다.
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Image, Pressable, Text, View, type GestureResponderEvent } from "react-native";
import { formatDuration } from "../shared/media";
import { messages } from "./i18n";
import { watchKeys } from "./web";

const HIDE_MS = 2500;
const JUMP = 10;
const FILL = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } as const;

function Round({ icon, label, size = 40, dark, text, onPress }: { icon: string; label: string; size?: number; dark?: boolean; text?: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={(state) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: state.pressed || (state as { hovered?: boolean }).hovered ? "rgba(255,255,255,0.2)" : dark ? "rgba(0,0,0,0.5)" : "transparent",
      })}
    >
      <Icon name={icon} size={Math.round(size * (text ? 0.6 : 0.48))} color="#fff" />
      {text ? <Text style={{ position: "absolute", color: "#fff", fontSize: Math.round(size * 0.22), fontWeight: "700" }}>{text}</Text> : null}
    </Pressable>
  );
}

interface SeekProps {
  duration: number;
  time: number;
  buffered: readonly [number, number][];
  inPoint: number | null;
  outPoint: number | null;
  thumb: string | null;
  aspect: number;
  onSeek(time: number): void;
  onScrub(time: number | null): void;
  onHover(time: number | null): void;
}

function SeekBar({ duration, time, buffered, inPoint, outPoint, thumb, aspect, onSeek, onScrub, onHover }: SeekProps) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const total = duration || 1;
  const x = (at: number) => (Math.max(0, Math.min(at, total)) / total) * width;
  const timeAt = (left: number) => Math.max(0, Math.min(1, left / Math.max(1, width))) * total;
  const move = (event: GestureResponderEvent) => {
    const at = timeAt(event.nativeEvent.locationX);
    setDrag(at);
    onScrub(at);
  };
  const shown = drag ?? time;
  const tip = drag ?? hover;
  const thick = tip !== null ? 6 : 4;
  const knob = drag !== null ? 20 : 14;
  const line = { position: "absolute", top: 20 - thick / 2, height: thick, borderRadius: thick / 2 } as const;
  const thumbHeight = aspect >= 1 ? 90 : 140;
  const tipWidth = thumb && drag === null ? Math.round(thumbHeight * aspect) : 64;

  return (
    <View style={{ height: 40 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View pointerEvents="none" style={FILL}>
        <View style={[line, { left: 0, right: 0, backgroundColor: "rgba(255,255,255,0.25)" }]} />
        {buffered.map(([start, end]) => (
          <View key={start} style={[line, { left: x(start), width: x(end) - x(start), backgroundColor: "rgba(255,255,255,0.3)" }]} />
        ))}
        <View style={[line, { left: 0, width: x(shown), backgroundColor: "#fff" }]} />
        {inPoint !== null || outPoint !== null ? (
          <View style={{ position: "absolute", top: 28, height: 3, borderRadius: 2, left: x(inPoint ?? 0), width: x(outPoint ?? total) - x(inPoint ?? 0), backgroundColor: "#fbbf24" }} />
        ) : null}
        <View style={{ position: "absolute", top: 20 - knob / 2, left: x(shown) - knob / 2, width: knob, height: knob, borderRadius: knob / 2, backgroundColor: "#fff" }} />
        {tip !== null ? (
          <View style={{ position: "absolute", bottom: 38, left: Math.max(0, Math.min(width - tipWidth, x(tip) - tipWidth / 2)), width: tipWidth, alignItems: "center", gap: 6 }}>
            {thumb && drag === null ? (
              <Image source={{ uri: thumb }} resizeMode="cover" style={{ width: tipWidth, height: thumbHeight, borderRadius: 8, borderWidth: 2, borderColor: "#fff", backgroundColor: "#000" }} />
            ) : null}
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"], backgroundColor: "rgba(0,0,0,0.75)", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
              {formatDuration(tip)}
            </Text>
          </View>
        ) : null}
      </View>
      {/* 누르는 곳은 막대보다 넉넉하게 잡는다. */}
      <View
        accessibilityRole="adjustable"
        {...({ "aria-valuemin": 0, "aria-valuemax": Math.round(total), "aria-valuenow": Math.round(shown), "aria-valuetext": formatDuration(shown) } as object)}
        style={[FILL, { cursor: "pointer", touchAction: "none" } as object]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={move}
        onResponderMove={move}
        onResponderRelease={(event) => {
          setDrag(null);
          onScrub(null);
          onSeek(timeAt(event.nativeEvent.locationX));
        }}
        onResponderTerminate={() => {
          setDrag(null);
          onScrub(null);
        }}
        {...({
          onPointerMove: (event: { nativeEvent: { offsetX: number; pointerType?: string } }) => {
            if (event.nativeEvent.pointerType === "touch") return;
            const at = timeAt(event.nativeEvent.offsetX);
            setHover(at);
            onHover(at);
          },
          onPointerLeave: () => {
            setHover(null);
            onHover(null);
          },
        } as object)}
      />
    </View>
  );
}

export interface FullControlsProps extends SeekProps {
  title: string;
  playing: boolean;
  /** 불러오는 중이거나 오류가 나서 가운데 자리를 다른 표시가 쓰고 있다. */
  busy: boolean;
  muted: boolean;
  rate: number;
  onPlay(): void;
  onMute(): void;
  onRate(): void;
  onExit(): void;
}

export function FullControls(props: FullControlsProps) {
  const { title, playing, busy, muted, rate, time, duration, onPlay, onMute, onRate, onExit, onSeek, onScrub } = props;
  const { t } = useTranslation(messages);
  const [shown, setShown] = useState(true);
  const [touch, setTouch] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = drag !== null;
  const [pokes, setPokes] = useState(0);
  const touchRef = useRef(false);
  const poke = () => {
    setShown(true);
    setPokes((count) => count + 1);
  };

  useEffect(() => {
    if (!playing || dragging) return setShown(true);
    const timer = setTimeout(() => setShown(false), HIDE_MS);
    return () => clearTimeout(timer);
  }, [playing, dragging, pokes]);
  useEffect(() => watchKeys(poke), []);

  const jump = (by: number) => {
    poke();
    onSeek(time + by);
  };
  const playLabel = playing ? t("viewer.pause") : t("viewer.play");
  const playIcon = playing ? "Pause" : "Play";
  const fade = { opacity: shown ? 1 : 0, transitionProperty: "opacity", transitionDuration: "200ms" } as object;
  const events = shown ? "box-none" : "none";
  const side = { paddingLeft: "max(20px, env(safe-area-inset-left))", paddingRight: "max(20px, env(safe-area-inset-right))" };

  return (
    <View
      style={FILL}
      {...({
        onPointerDown: (event: { nativeEvent: { pointerType?: string } }) => {
          touchRef.current = event.nativeEvent.pointerType === "touch";
          setTouch(touchRef.current);
          if (shown) poke();
        },
        onPointerMove: (event: { nativeEvent: { pointerType?: string } }) => {
          if (event.nativeEvent.pointerType !== "touch") poke();
        },
      } as object)}
    >
      <Pressable
        accessibilityLabel={playLabel}
        onPress={() => {
          if (!touchRef.current) onPlay();
          else if (shown && playing) setShown(false);
          else poke();
        }}
        style={[FILL, { cursor: shown ? "auto" : "none" } as object]}
      />

      <View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: 20, paddingBottom: 40, backgroundImage: "linear-gradient(rgba(0,0,0,0.6), transparent)" } as object, side as object, fade]}>
        <Text numberOfLines={1} style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>
          {title}
        </Text>
      </View>

      {!busy && (touch || !playing) && !dragging ? (
        <View pointerEvents={events} style={[FILL, { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 28 }, fade]}>
          {touch ? <Round icon="RotateCcw" text={String(JUMP)} size={52} dark label={t("viewer.back10")} onPress={() => jump(-JUMP)} /> : null}
          <Round icon={playIcon} size={72} dark label={playLabel} onPress={onPlay} />
          {touch ? <Round icon="RotateCw" text={String(JUMP)} size={52} dark label={t("viewer.forward10")} onPress={() => jump(JUMP)} /> : null}
        </View>
      ) : null}

      <View
        pointerEvents={events}
        style={[
          { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: 48, paddingBottom: "max(12px, env(safe-area-inset-bottom))", backgroundImage: "linear-gradient(transparent, rgba(0,0,0,0.75))" } as object,
          side as object,
          fade,
        ]}
      >
        <SeekBar
          {...props}
          onScrub={(at) => {
            setDrag(at);
            onScrub(at);
          }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginHorizontal: -8 }}>
          <Round icon={playIcon} label={playLabel} onPress={onPlay} />
          {touch ? null : <Round icon="RotateCcw" text={String(JUMP)} label={t("viewer.back10")} onPress={() => jump(-JUMP)} />}
          {touch ? null : <Round icon="RotateCw" text={String(JUMP)} label={t("viewer.forward10")} onPress={() => jump(JUMP)} />}
          <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"], marginLeft: 6 }}>
            {formatDuration(drag ?? Math.min(time, duration || time))}
            <Text style={{ color: "rgba(255,255,255,0.65)", fontWeight: "400" }}> / {formatDuration(duration)}</Text>
          </Text>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" accessibilityLabel={t("viewer.speed")} onPress={onRate} style={{ height: 40, minWidth: 40, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>{rate}×</Text>
          </Pressable>
          <Round icon={muted ? "VolumeX" : "Volume2"} label={t("viewer.mute")} onPress={onMute} />
          <Round icon="Minimize" label={t("viewer.exitFullscreen")} onPress={onExit} />
        </View>
      </View>
    </View>
  );
}
