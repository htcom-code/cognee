import type { Translator } from "./types";
import type en from "./messages/en.json";

type ErrorKey = keyof typeof en["errors"]["known"];

/**
 * The fixed messages the server and the request code answer with, as patterns.
 * What a pattern captures fills the placeholders named after its key.
 */
export const KNOWN_ERRORS: readonly [RegExp, ErrorKey, ...string[]][] = [
  [/^No connection to the server\.$/, "noConnection"],
  [/^Request timed out\.$/, "timedOut"],
  [/^Something went wrong$/, "somethingWrong"],
  [/^Session expired$/, "sessionExpired"],
  [/^Forbidden$/, "forbidden"],
  [/^Not authorized(?: (?:for|to read) this dataset)?$/, "forbidden"],
  [/^Request owner does not have (?:necessary )?permission: \[\w+\] for (?:all datasets requested|any dataset)\.$/, "forbidden"],
  [/^User does not have permission on documents\.$/, "forbidden"],
  [/^Internal Server Error$/, "server"],
  [/^Cannot connect to the Cognee server at (.+)\. Is it running\?$/, "cannotConnect", "url"],
  [/^Failed to connect to local backend$/, "backendFailed"],
  [/^Local backend returned (\d+): (.*)$/, "backendStatus", "status", "reason"],
  [/^API key not found$/, "apiKeyNotFound"],
  [/^You have reached the maximum number of API keys\.$/, "apiKeyLimit"],
  [/^Failed to create API key, please try again\.$/, "apiKeyCreate"],
  [/^The stream sent nothing for ([\d.]+) s\.$/, "streamSilent", "seconds"],
  [/^Recall failed(?: \(\d+\))?$/, "recall"],
  [/^An error occurred during recall\.$/, "recall"],
  [/^The connection dropped before the answer was delivered\.$/, "answerDropped"],
  [/^Delete failed: (\d+)$/, "delete", "status"],
  [/^Status check failed: (\d+)$/, "statusCheck", "status"],
  [/^Failed to download file: (\d+)$/, "download", "status"],
  [/^Config (?:read|store) failed: (\d+)$/, "config", "status"],
  [/^Dataset (\S+) processing ended with status: (.+)$/, "processingEnded", "dataset", "status"],
  [/^Upload stopped waiting after (\d+)s \(.*\)\. The server may still be processing them\.$/, "uploadWait", "seconds"],
  [/^Upload failed: (\d+)$/, "uploadStatus", "status"],
  [/^Not connected to a workspace$/, "notConnected"],
  [/^Upload cancelled$/, "uploadCancelled"],
  [/^Still connecting to your workspace\. Try the upload again in a moment\.$/, "uploadConnecting"],
  [/^An upload is already in progress\. Wait for it to finish before starting another\.$/, "uploadBusy"],
  // Not anchored, and before the general upload errors: they may carry it as their reason.
  [/Speech recognition is not configured on this server: the LLM provider '(.+?)' has no transcription model '(.+?)'\./, "speechNotConfigured", "provider", "model"],
  [/^An error occurred during remember\.$/, "remember"],
  [/^An error occurred during remember: ([\s\S]+)$/, "rememberReason", "reason"],
  [/^Remember service temporarily unavailable\.$/, "rememberUnavailable"],
  [/^Invalid remember request\.$/, "rememberInvalid"],
  [/^Dataset not found$/, "datasetNotFound"],
  [/^Dataset \(\S+\) not found\.$/, "datasetNotFound"],
  [/^Error creating dataset\.$/, "datasetCreate"],
  [/^Error retrieving datasets\.$/, "datasetList"],
  [/^LLM schema inference failed\.$/, "schemaInference"],
  [/^LLM custom prompt generation failed\.$/, "promptGeneration"],
  [/^Ontology key already exists\.$/, "ontologyExists"],
  [/^Ontology key not found(?: or invalid)?\.$/, "ontologyNotFound"],
  [/^Ontology upload failed\.$/, "ontologyUpload"],
  [/^Ontology delete failed\.$/, "ontologyDelete"],
  [/^Invalid ontology request\.$/, "ontologyInvalid"],
  [/^Skill ingestion failed \(HTTP (\d+)\)$/, "skillIngest", "status"],
  [/^Failed to ingest skill$/, "skillIngestFailed"],
  [/^Failed to build the visualization payload$/, "graphPayload"],
  [/^Agent with name '(.+)' already exists$/, "agentExists", "name"],
  [/^Agent not found$/, "agentNotFound"],
  [/^Failed to create agent(?: \(\d+\))?$/, "agentCreate"],
  [/^The Google integration request failed\.$/, "google"],
  [/^The server returned an unexpected Google authorization URL\.$/, "googleUrl"],
  [/^The server did not accept the sync request\.$/, "syncRefused"],
  [/^(\S+) (?:account )?is not connected$/, "integrationNotConnected", "provider"],
  [/^(\S+) integration is not configured on this server\.$/, "integrationNotConfigured", "provider"],
  [/^(\S+) is limiting requests; try again shortly$/, "integrationLimited", "provider"],
  [/^(\S+) is syncing; disconnect once the sync has finished$/, "integrationSyncing", "provider"],
  [/^(\S+) disconnected, but its data could not be deleted$/, "integrationDataKept", "provider"],
  [/^Could not check the (\S+) selection; try again$/, "integrationSelection", "provider"],
  [/^Could not list (\S+) resources$/, "integrationResources", "provider"],
  [/^Your access to this team is read only\. The team's owner and admins can change that\.$/, "accessReadOnly"],
  [/^Only the owner of the team can change the owner and admins, or make one\.$/, "adminsOwnerOnly"],
  [/^The owner of a team always manages it\.$/, "ownerManages"],
  [/^This person manages the team through a role\. Take them out of the role first\.$/, "adminByRole"],
  [/^The admin scope is for the owner and admins of the team\.$/, "adminScopeManagersOnly"],
  [/^Only the server's administrator and the admins of a team can create a team\.$/, "teamCreate"],
  [/^Another system account has this name\.$/, "systemNameTaken"],
  [/^A system account needs a name, and not an address\.$/, "systemName"],
  [/^This system account owns (\d+) datasets\. Delete those first, or block it\.$/, "systemOwnsDatasets", "count"],
  [/^This system account has as many keys as it may\.$/, "systemKeyLimit"],
  [/^This system account has no such key\.$/, "apiKeyNotFound"],
  [/^There is no system account with this id\.$/, "systemGone"],
  [/^A system account never manages a team\.$/, "systemNeverManages"],
  [/^Only a server administrator can do this\.$/, "administratorsOnly"],
  [/^The server needs at least one administrator\.$/, "lastAdministrator"],
  [/^Somebody else has decided about this account already\.$/, "accountDecided"],
  [/^This request was decided or withdrawn already\.$/, "requestDecided"],
  [/^There is no such request\.$/, "requestGone"],
  [/^There is no (?:approved )?account with this id\.$/, "accountGone"],
  [/^Only a refused account can ask again\.$/, "accountNotRefused"],
  [/^This team does not accept requests\.$/, "teamClosed"],
  [/^You are in this team already\.$/, "alreadyMember"],
  [/^You have asked this team already\.$/, "alreadyAsked"],
  [/^Your account is waiting for the approval of a server administrator\.$/, "accountWaiting"],
  [/^A server administrator has refused your account\. You can ask again in the web UI\.$/, "accountRefused"],
  [/^You are not working in a team\. Choose one of yours, or ask to join one in the web UI\.$/, "noTeam"],
  [/^On this server everybody works in a team\.$/, "teamsOnly"],
  [/^The address of an account that logs in with a provider cannot be changed\.$/, "providerAddress"],
  [/^An account that logs in with a provider has no password\.$/, "providerPassword"],
  [/^User is not authorized to manage users for this tenant$/, "manageTeam"],
  [/^User is not authorized to (?:grant|revoke) capabilities for this tenant$/, "manageAdmins"],
  [/^An agent has the access of the person who created it\.$/, "agentAccess"],
  [/^User not found in this tenant\.$/, "memberNotFound"],
  // Not anchored: a failed build's stored reason starts with the error's name and ends with its causes.
  [/The answer of model (.+?) did not fit while extracting the graph of document '(.*?)'\./, "answerTooLong", "model", "document"],
  [/^This server does not offer the model '(.+)'\.$/, "modelNotOffered", "model"],
  [/^The model '(.+)' this team chose is no longer available on this server\. Nothing was sent to another model\. The team's owner or an admin can choose again in Settings > LLM\.$/, "modelRemoved", "model"],
];

const PROVIDER_NAMES: Record<string, string> = { google_drive: "Google Drive", gmail: "Gmail" };

/** An error message in the reader's language; one that is not known stays as the server wrote it. */
export function errorText(message: string, t: Translator<"errors">): string {
  // The API ends its messages with the name of the error: "… [PermissionDeniedError]".
  const text = message.trim().replace(/ \[\w+\]$/, "");
  for (const [pattern, key, ...names] of KNOWN_ERRORS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const values = Object.fromEntries(names.map((name, index) => [name, match[index + 1]]));
    if (values.provider) values.provider = PROVIDER_NAMES[values.provider] ?? values.provider;
    // tsc cannot relate a key picked at run time to its placeholders; errorText.test.ts checks them.
    return (t as unknown as (key: string, values: Record<string, string>) => string)(`known.${key}`, values);
  }
  return message;
}
