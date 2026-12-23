// console.log("gptutils.js: Loaded");
import { db } from "./db.js";

import { gpt } from "./gpt.js"; // addOrUpdateCompanyAndPostData:extracts_create_for_post
import { pup } from "./pup_gpt.js"; // gptCompanyDat:crawlCompanyName, extractFromPost:sitemapUpdateLinkText

import { callChatGPT, splitTextIntoChunks, mergeRecords } from "./gpt_call.js";
import { normalizeJobMetadataExtraction } from "./job_metadata.js";

//
//
//
//
//
//
//
// SECONDARY AI FUNCTIONS
//
//
//
//
//
//
//

//~~~~ Basics


// puppeteer. Does NOT create record.
async function gptCompanyAndPostData(jobPost, user_id, oaikey, options = {}) {
  console.group("GPT:gptCompany:");
  const post = [
    {
      role: "system",
      content: `
You are an AI job information extractor that returns json data.
Process the user provided text, extract the following information and return it in the form shown below:
{
companyName: [],
websiteUrl: [],
jobs:[ { jobTitle, link } ]
}
Ensure all the links are accurately captured and use a full URL that includes the protocol (http/https).
companyName - The company's name or empty if the text is not a job post or in the url.
websiteUrl - The company's website URL.
jobs - An object array where each entry contains a job title and a link to the job post (if it exists).
Return an empty array for attributes where valid values are not found.`
    },
    {
      role: "user",
      content: jobPost
    }
  ]
  const chatGPTResponse = await callChatGPT(post, "gpt-5.6-terra", 4096, false, false, user_id, oaikey, undefined, "jobs");
  const companyRecord = normalizeJobMetadataExtraction(chatGPTResponse, {
    jobPost,
    explicitCompanyName: options.explicitCompanyName,
  });
  if (!companyRecord) {
    console.groupEnd();
    return false;
  }
  companyRecord.websiteUrl = companyRecord.websiteUrl || (companyRecord.companyName && (await pup.crawlCompanyName(companyRecord.companyName))) || '';
  console.groupEnd();
  return companyRecord;
}

// 1. Sends bad queries to junk,
// 2. updates existing company records with post info.
// 3. inserts post info into posts table.
async function addOrUpdateCompanyAndPostData(metaData, oaikey) {
  console.group("addOrUpdateCompanyAndPostData");
  let {companyName, jobs, websiteUrl, user_id} = metaData
  let company_id = false;
  if (!companyName || !Array.isArray(jobs) || jobs.length == 0) {
    console.log(":db:insertJunkRecord");
    await db.insertJunkRecord(metaData);
    console.groupEnd();
    return false;
  }
  console.log(":handlecompany:")//, Object.keys(metaData));
  company_id = await db.handleCompany(metaData); // Insert or updates
  // console.log("handlecompany ID::", { company_id });
  let post = (await db.selectPostsTable(metaData))[0]; // Uses gptCompanyDat.text to find post.
  console.log(":db.selectPostsTable:#CheckExist") //, JSON.stringify(post));
  let post_id = post?.id;
  if (!post_id) {
    console.group(":INSERT POST:");
    // console.log(":db:insertPost:");s
    metaData.company_id = company_id;
    let links = await db.insertPosts(metaData);
    if (!links.find(link => link.link === websiteUrl)) {
      // links = (await pup.sitemap(company_id, "sitemap")).links;
      links = []
    }
    console.log("db:selectPost:");
    post = (await db.selectPostsTable(metaData))[0];
    post_id = post?.id;
    post_id && console.log(":extracts_create_for_post:");
    post_id && (await gpt.extracts_create_for_post({ company_id, post_id, user_id, oaikey }));
    post = await db.getExistingPost(post_id, user_id);
    console.groupEnd();
  } else {
    console.log("POST:ALREADYEXISTS:");
  }
  post.companyName = companyName
  // console.log('addOrUpdateCompanyAndPostData RETURNING POST:', post);
  console.groupEnd();
  return post;
}

//~~~~ Post

const maxChunkSize = 24000;
const overlapFraction = 0.2;

const jobAttributes = 'remoteAvailable,isRemote,instructionsToApplicant,emailApplicationTo,emailApplicationSubjectLine,applicationUrl,supplementalUrls,benefits,careerPageOrJobsBoard,compensation,departmentOrTeam,description,education,expectations,experience,infrastructure,languages,qualifications,responsibilities,role,skills,tasks,terms,tools';
const companyAttributes = 'achievements,clients,coreActivities,culture,currentEvents,founded,industry,investors,mission,partners,products,size,whyWorkForUs';

function customServer(oaikey) {
  // Match callChatGPT's originating profile, including callers that pass a legacy key.
  const profile = oaikey && typeof oaikey === 'object' ? oaikey : globalThis.window?.userData;
  return globalThis.FreeJobModels.connection(profile).local;
}

async function extract(insert, attributes, text, retries = 0, user_id = false, oaikey = false) {
  const prompt = [
    {
      role: "system",
      content: `
You are an AI job information extractor that returns json data.
Process the user provided text, extract the following information and return it in the form shown below:
{${attributes}}
Ensure all the links are accurately captured and use a full URL that includes the protocol (http/https).
The returned JSON should be a flat object with no nested structures.
Every single attribute should be an array, even if it contains only one value.
Return an empty array for attributes when valid values are not found.
    `
    },
    {
      role: "user",
      content: text
    }
  ];
  const response = await callChatGPT(prompt, "gpt-5.6-terra", 4096, false, false, user_id, oaikey, undefined, "jobs");
  if (!response) return {};
  try {
    return JSON.parse(response);
  } catch (error) {
    if (retries === 0 && !customServer(oaikey) && !error.message.includes("Unexpected end of JSON input")) {
      return extract(insert, attributes, text, retries + 1, user_id, oaikey);
    }
    return {};
  }
}

async function extractChunks({ text, user_id, oaikey }, attributes) {
  // Some custom servers allow only one active request. Merge overlapping chunks
  // locally on these servers so consolidation doesn't consume an extra request.
  const chunks = splitTextIntoChunks(text, maxChunkSize, overlapFraction);
  const records = [];
  for (const chunk of chunks) {
    records.push(await extract('', attributes, chunk, 0, user_id, oaikey));
  }
  return mergeRecords(records, user_id, oaikey, !customServer(oaikey));
}

const extractCompanyInfo = record => extractChunks(record, companyAttributes);
const extractJobInfo = record => extractChunks(record, jobAttributes);

async function extractFromPost(record) {
  const [merged] = await extractChunks(record, `${jobAttributes},${companyAttributes}`);
  return merged;
}

async function extractCreateForPost(extract, companyName, jobTitle, force, post_id, company_id, user_id, oaikey) {
  console.group(":extractCreateForPost:");
  console.log(extract);
  if (extract.extract && !force) {
    console.log(':Premature-END:')
    console.groupEnd();
    return false;
  }
  if (!extract.text) {
    // console.log("extractCreateForPos - Fetching Text for extract.id", { sitemap_id: extract.id });
    extract.text = await pup.sitemapUpdateLinkText({
      sitemap_id: extract.id,
      user_id,
      oaikey
    });
  }
  let record = false;
  if (extract.type == "specific") {
    record = await extractFromPost({
      companyName,
      jobTitle,
      ...extract,
      user_id,
      oaikey
    });
  } else if (extract.type == "generic") {
    record = (
      await extractCompanyInfo({
        companyName,
        jobTitle,
        ...extract,
        user_id,
        oaikey
      })
    )[0];
  } else if (extract.type == "post") {
    //
    // Use a part of the record to update the meta for the post.
    //
    //
    record = await extractFromPost({
      companyName,
      jobTitle,
      ...extract,
      user_id,
      oaikey
    });
    let meta = await db.getPostMeta(post_id, user_id);

    meta = JSON.parse(meta || '{}');

    let { instructionsToApplicant, emailApplicationTo, emailApplicationSubjectLine, applicationUrl, supplementalUrls, remoteAvailable } = record;
    let newMeta = {
      instructionsToApplicant,
      emailApplicationTo,
      emailApplicationSubjectLine,
      applicationUrl,
      supplementalUrls,
      remoteAvailable
    };
    Object.keys(newMeta).forEach(key => {
      delete record[key];
      let val = newMeta[key] || [""];
      if (val.length) {
        val = val[0];
      }
      meta[key] = newMeta[key];
    });
    await db.updatePostMeta(post_id, meta, user_id);
    console.log('Updated Post Meta, Got record...', {post_id, meta})
  } else {
    // console.log("extractCreateForPos: unknown type", extract);
  }
  if (record) {
    await db.createOrUpdateExtract(company_id, post_id, extract, record, user_id);
  }
  console.log("extractCreateForPost:END", record);
  console.groupEnd();
  return record;
}

//~~~~ Export

let gptutils = {
  gptCompanyAndPostData,
  addOrUpdateCompanyAndPostData,
  extractCreateForPost,
  extract,
  extractCompanyInfo,
  extractJobInfo,
  extractFromPost
};
export { gptutils };
