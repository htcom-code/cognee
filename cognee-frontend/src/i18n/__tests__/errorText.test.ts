import { createTranslator } from "use-intl/core";
import { errorText, KNOWN_ERRORS } from "../errorText";
import en from "../messages/en.json";
import ko from "../messages/ko.json";
import { englishTranslator } from "../testing";

const english = englishTranslator("errors");
const korean = createTranslator({ locale: "ko", messages: ko as unknown as typeof en, namespace: "errors" });

describe("errorText", () => {
  it.each(KNOWN_ERRORS.map(([pattern, key, ...names]) => ({ key, pattern, names })))(
    "$key: what $pattern captures fills the placeholders of its text",
    ({ key, pattern, names }) => {
      const captures = new RegExp(`${pattern.source}|`).exec("")!.length - 1;
      const placeholders = [...en.errors.known[key].matchAll(/\{(\w+)\}/g)].map((match) => match[1]);

      expect(names).toHaveLength(captures);
      expect([...names].sort()).toEqual(placeholders.sort());
    },
  );

  it("keeps the English message as it was", () => {
    expect(errorText("Delete failed: 503", english)).toBe("Delete failed: 503");
    expect(errorText("Upload cancelled", english)).toBe("Upload cancelled");
  });

  it("translates a known message with its values", () => {
    expect(errorText("Delete failed: 503", korean)).toBe("삭제하지 못했습니다(오류 503)");
    expect(errorText("google_drive is not connected", korean)).toContain("Google Drive");
  });

  it("knows a refusal of the API, which ends with the name of the error", () => {
    const refusal = "Request owner does not have necessary permission: [delete] for all datasets requested. [PermissionDeniedError]";
    expect(errorText(refusal, korean)).toBe("권한이 없습니다");
  });

  it("says why a graph was not built when the model's answer was cut off, from a failed build's stored reason", () => {
    const stored =
      "GraphExtractionAnswerTooLongError: The answer of model ollama_chat/qwen3.5:9b did not fit while extracting the graph of " +
      "document 'handbook'. Its last try ended for length after 12240 answer tokens on a prompt of 4144 tokens; the text was " +
      "already cut 2 times, down to 512 characters. (Status code: 422) Fix: Give the model a larger context window; caused by LLMOutputTruncatedError: L…";

    expect(errorText(stored, korean)).toBe(
      "handbook 문서의 그래프를 만드는 중 ollama_chat/qwen3.5:9b 모델의 답이 길이 제한에 걸려 끊겼고, 그래서 그래프를 만들지 못했습니다. " +
        "서버 설정으로 고쳐야 합니다. 운영자에게 모델의 컨텍스트 크기를 늘리거나 조각 크기(DEFAULT_CHUNK_SIZE)를 줄여 달라고 한 뒤 다시 만드세요.",
    );
    expect(errorText(stored, english)).toContain("was cut off for length while building the graph of the document handbook");
  });

  it("tells a limited member what limits them and who can change it", () => {
    const refusal = "Your access to this team is read only. The team's owner and admins can change that. [PermissionDeniedError]";
    expect(errorText(refusal, korean)).toBe("이 팀에서는 읽기 권한만 있습니다. 팀의 소유자와 관리자가 권한을 바꿀 수 있습니다.");
  });

  it("says that speech recognition is missing when an audio file is refused", () => {
    const refusal =
      "Speech recognition is not configured on this server: the LLM provider 'ollama' has no transcription model " +
      "'whisper-1'. Audio and video files cannot be added until it is. [SpeechRecognitionNotConfiguredError]";

    expect(errorText(refusal, korean)).toBe(
      "이 서버에는 음성 인식이 설정되어 있지 않아 음성·영상 파일을 추가할 수 없습니다. 음성 인식 모델(whisper-1)이 ollama에 없습니다. " +
        "운영자에게 음성 인식 모델(TRANSCRIPTION_MODEL)을 설정해 달라고 하세요.",
    );
    expect(errorText(refusal, english)).toContain("The provider ollama has no speech-to-text model whisper-1.");
    // Also as the reason of a general upload error.
    expect(errorText(`An error occurred during remember: ${refusal}`, korean)).toContain("음성 인식이 설정되어 있지 않아");
  });

  it("leaves a message it does not know as the server wrote it", () => {
    expect(errorText("column \"x\" does not exist", korean)).toBe("column \"x\" does not exist");
  });
});
